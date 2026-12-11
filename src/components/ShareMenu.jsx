import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DEFAULT_LISTING_SHARE_COVER } from "../lib/listingCover";
import { publicShareImageUrl } from "../lib/listingSocialMetadata";

const SHARE_SHEET_MEDIA = "(max-width: 39.999rem), (pointer: coarse)";
const BLUESKY_POST_LIMIT = 300;

function blueskyMessage(title, url) {
  const message = `${title} ${url}`;
  if (message.length <= BLUESKY_POST_LIMIT) return message;
  const graphemes = typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter().segment(title), ({ segment }) => segment)
    : Array.from(title);
  const titleLimit = BLUESKY_POST_LIMIT - url.length - 1;
  if (titleLimit < 2) return url;
  if (graphemes.length <= titleLimit) return message;
  return `${graphemes.slice(0, titleLimit - 1).join("").trimEnd()}… ${url}`;
}

/**
 * Share menu for a listing profile.
 *
 * The old button called `navigator.share` and, when that didn't exist (every
 * desktop browser except Safari), fell back to `navigator.clipboard` — whose
 * failure path was an empty catch block. So on desktop the button either
 * copied silently with no feedback, or did literally nothing, with no way to
 * tell which. This gives the destinations people actually expect, and always
 * confirms what happened.
 */

/** Clipboard with a fallback for insecure origins, where the async API is unavailable. */
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path below */
  }

  // execCommand is deprecated but still the only thing that works on
  // http:// origins and in older browsers — worth keeping as a backstop
  // rather than leaving the user with a dead button.
  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  el.style.position = "fixed";
  el.style.opacity = "0";
  try {
    document.body.appendChild(el);
    el.select();
    return Boolean(document.execCommand?.("copy"));
  } catch {
    return false;
  } finally {
    el.remove();
  }
}

export default function ShareMenu({
  title,
  url,
  whatsAppUrl,
  imageUrl,
  className = "",
  buttonClassName = "",
  iconOnly = false,
  showLabelOnMobile = false,
  placement = "bottom",
}) {
  const [layout, setLayout] = useState(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [nativeShareFailed, setNativeShareFailed] = useState(false);
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const closeRef = useRef(null);
  const sheetViewportRef = useRef(null);
  const manualCopyRef = useRef(null);
  const open = layout !== null;
  const sheet = layout === "sheet";

  const shareUrl = url || (typeof window !== "undefined" ? window.location.href : "");
  const encodedUrl = encodeURIComponent(shareUrl);
  const shareTitle = String(title ?? "").replace(/\s+/g, " ").trim() || "Connect767 listing";
  const shareData = { title: shareTitle, url: shareUrl };
  const pinImageUrl = publicShareImageUrl(imageUrl, shareUrl) || DEFAULT_LISTING_SHARE_COVER.url;
  const canShareNatively = typeof navigator !== "undefined" && typeof navigator.share === "function" &&
    (!navigator.canShare || navigator.canShare(shareData));
  const encodedTitle = encodeURIComponent(shareTitle);
  const encodedMessage = encodeURIComponent(`${shareTitle} ${shareUrl}`);
  const whatsappText = whatsAppUrl
    ? encodeURIComponent(new URL(whatsAppUrl, shareUrl).href)
    : encodedMessage;
  const desktopPosition = placement === "top"
    ? "bottom-full mb-2"
    : "top-full mt-2";

  const closeMenu = useCallback(() => {
    setLayout(null);
    triggerRef.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    if (!sheet) return;
    const panelViewport = sheetViewportRef.current;
    const visibleViewport = window.visualViewport;
    const fitViewport = () => {
      panelViewport.style.top = `${visibleViewport?.offsetTop ?? 0}px`;
      panelViewport.style.left = `${visibleViewport?.offsetLeft ?? 0}px`;
      panelViewport.style.height = `${visibleViewport?.height ?? window.innerHeight}px`;
      panelViewport.style.width = `${visibleViewport?.width ?? window.innerWidth}px`;
    };

    fitViewport();
    window.addEventListener("resize", fitViewport);
    visibleViewport?.addEventListener("resize", fitViewport);
    visibleViewport?.addEventListener("scroll", fitViewport);
    return () => {
      window.removeEventListener("resize", fitViewport);
      visibleViewport?.removeEventListener("resize", fitViewport);
      visibleViewport?.removeEventListener("scroll", fitViewport);
    };
  }, [sheet]);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (copyFailed) manualCopyRef.current?.focus();
  }, [copyFailed]);

  useEffect(() => {
    if (!open) return;
    const media = window.matchMedia?.(SHARE_SHEET_MEDIA);
    const onLayoutChange = (event) => setLayout(event.matches ? "sheet" : "popover");
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setLayout(null);
    };
    const onKey = (e) => e.key === "Escape" && closeMenu();
    if (sheet) closeRef.current?.focus({ preventScroll: true });
    else document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    media?.addEventListener?.("change", onLayoutChange);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      media?.removeEventListener?.("change", onLayoutChange);
    };
  }, [open, sheet, closeMenu]);

  const targets = [
    {
      key: "whatsapp",
      label: "WhatsApp",
      icon: "ri-whatsapp-line",
      href: `https://wa.me/?text=${whatsappText}`,
    },
    {
      key: "facebook",
      label: "Facebook",
      icon: "ri-facebook-circle-line",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
    },
    {
      key: "x",
      label: "X / Twitter",
      icon: "ri-twitter-x-line",
      href: `https://x.com/intent/tweet?url=${encodedUrl}&text=${encodedTitle}`,
    },
    {
      key: "linkedin",
      label: "LinkedIn",
      icon: "ri-linkedin-line",
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
    },
    {
      key: "threads",
      label: "Threads",
      icon: "ri-threads-line",
      href: `https://www.threads.com/intent/post?url=${encodedUrl}&text=${encodedTitle}`,
    },
    {
      key: "bluesky",
      label: "Bluesky",
      icon: "ri-cloud-line",
      href: `https://bsky.app/intent/compose?text=${encodeURIComponent(blueskyMessage(shareTitle, shareUrl))}`,
    },
    {
      key: "telegram",
      label: "Telegram",
      icon: "ri-telegram-2-line",
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodedTitle}`,
    },
    {
      key: "reddit",
      label: "Reddit",
      icon: "ri-reddit-line",
      href: `https://www.reddit.com/submit?url=${encodedUrl}&title=${encodedTitle}`,
    },
    {
      key: "pinterest",
      label: "Pinterest",
      icon: "ri-pinterest-line",
      href: `https://www.pinterest.com/pin/create/button/?url=${encodedUrl}&media=${encodeURIComponent(pinImageUrl)}&description=${encodedTitle}`,
    },
    {
      key: "email",
      label: "Email",
      icon: "ri-mail-line",
      href: `mailto:?subject=${encodedTitle}&body=${encodedMessage}`,
    },
    {
      key: "sms",
      label: "Text message",
      icon: "ri-message-2-line",
      href: `sms:?&body=${encodedMessage}`,
    },
  ];

  const handleCopy = async () => {
    const ok = await copyToClipboard(shareUrl);
    setCopied(ok);
    setCopyFailed(!ok);
  };

  const handleNativeShare = async () => {
    setNativeShareFailed(false);
    try {
      await navigator.share(shareData);
      closeMenu();
    } catch (error) {
      if (error?.name !== "AbortError") setNativeShareFailed(true);
    }
  };

  const menu = open && (
    <div
      role="menu"
      aria-label="Share"
      data-placement={placement}
      className={`rounded-xl border border-background-200/70 bg-background-50 shadow-xl ${sheet
        ? "relative mx-auto max-h-full w-full max-w-xl touch-pan-y scroll-pt-14 overflow-y-auto overscroll-contain"
        : `absolute right-0 z-[70] w-72 max-h-[calc(100dvh-1.5rem)] overflow-y-auto ${desktopPosition}`}`}
    >
      {sheet && (
        <div className="sticky top-0 z-10 flex items-center justify-between bg-background-50 px-4 py-2">
          <span className="text-sm font-semibold text-foreground-950">Share</span>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close share menu"
            onClick={closeMenu}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-background-100 text-foreground-700"
          >
            <i className="ri-close-line text-lg" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="p-1.5">
        <div className={`grid gap-0.5 ${sheet && canShareNatively ? "grid-cols-2" : "grid-cols-1"}`}>
          {canShareNatively && (
            <button
              type="button"
              role="menuitem"
              onClick={handleNativeShare}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-foreground-800 hover:bg-background-100 cursor-pointer"
            >
              <i className="ri-share-line text-foreground-500" aria-hidden="true" />
              More apps…
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={handleCopy}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-foreground-800 hover:bg-background-100 cursor-pointer"
          >
            <i className={copied ? "ri-check-line text-primary-600" : "ri-link text-foreground-500"} aria-hidden="true" />
            {copied ? "Link copied" : "Copy link"}
          </button>
        </div>
        {nativeShareFailed && (
          <p role="status" className="px-3 py-1.5 text-xs text-foreground-600">
            Choose a share option below or copy the link.
          </p>
        )}

        {copyFailed && (
          <input
            ref={manualCopyRef}
            aria-label="Copy this link manually"
            readOnly
            value={shareUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full mt-1 mb-1 px-2 py-1.5 text-[11px] font-mono rounded border border-background-300 bg-background-100 text-foreground-700"
          />
        )}

        <div className="h-px bg-background-200/70 my-1.5" />

        <p className="px-3 pb-1 pt-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-foreground-500">
          Share to
        </p>

        <div className={`grid grid-cols-2 gap-0.5 ${sheet ? "sm:grid-cols-3" : "max-h-72 overflow-y-auto"}`}>
          {targets.map((t) => (
            <a
              key={t.key}
              role="menuitem"
              href={t.href}
              target={t.href.startsWith("https:") ? "_blank" : undefined}
              rel="noopener noreferrer"
              onClick={closeMenu}
              className="flex min-w-0 items-center gap-2 px-3 py-2 rounded-lg text-sm text-foreground-800 hover:bg-background-100 cursor-pointer"
            >
              <i className={`${t.icon} shrink-0 text-foreground-500`} aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{t.label}</span>
            </a>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) {
            closeMenu();
            return;
          }
          setCopied(false);
          setCopyFailed(false);
          setNativeShareFailed(false);
          setLayout(window.matchMedia?.(SHARE_SHEET_MEDIA)?.matches ? "sheet" : "popover");
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Share"
        title={iconOnly ? "Share" : undefined}
        className={iconOnly
          ? `flex h-9 w-9 items-center justify-center rounded-full bg-background-50/95 text-foreground-700 shadow-sm backdrop-blur transition-colors hover:text-primary-700 cursor-pointer ${buttonClassName}`
          : `inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg border border-background-300 text-foreground-700 hover:bg-background-100 cursor-pointer whitespace-nowrap transition-colors ${buttonClassName}`}
      >
        <i className="ri-share-forward-line" aria-hidden="true" />
        {!iconOnly && <span className={showLabelOnMobile ? "inline" : "hidden sm:inline"}>Share</span>}
      </button>

      {sheet ? createPortal(
        <div
          ref={sheetViewportRef}
          className="fixed top-0 left-0 z-[70] flex h-screen w-screen items-end pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label="Dismiss share menu"
            onClick={closeMenu}
            className="absolute inset-0 touch-none cursor-default bg-foreground-950/35"
          />
          {menu}
        </div>,
        document.body,
      ) : menu}
    </div>
  );
}
