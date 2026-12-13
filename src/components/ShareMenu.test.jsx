import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShareMenu from "./ShareMenu";
import { DEFAULT_LISTING_SHARE_COVER } from "../lib/listingCover";

describe("ShareMenu", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("prefills every external destination with the expected title, URL or message", () => {
    const title = "Café & Cacao — A + B 🌴";
    const url = "https://connect767.com/listings/cafe-cacao?ref=tea%26cake&slot=1#details";
    const imageUrl = "https://admin.connect767.com/wp-content/uploads/cafe-cacao.jpg?size=large&v=2";
    const message = `${title} ${url}`;
    render(<ShareMenu title={title} url={url} imageUrl={imageUrl} />);

    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    const destinations = [
      ["WhatsApp", "https://wa.me/", { text: message }],
      ["Facebook", "https://www.facebook.com/sharer/sharer.php", { u: url }],
      ["X / Twitter", "https://x.com/intent/tweet", { url, text: title }],
      ["LinkedIn", "https://www.linkedin.com/sharing/share-offsite/", { url }],
      ["Threads", "https://www.threads.com/intent/post", { url, text: title }],
      ["Bluesky", "https://bsky.app/intent/compose", { text: message }],
      ["Telegram", "https://t.me/share/url", { url, text: title }],
      ["Reddit", "https://www.reddit.com/submit", { url, title }],
      ["Pinterest", "https://www.pinterest.com/pin/create/button/", { url, media: imageUrl, description: title }],
      ["Email", "mailto:", { subject: title, body: message }],
      ["Text message", "sms:", { body: message }],
    ];

    for (const [name, endpoint, params] of destinations) {
      const link = screen.getByRole("menuitem", { name });
      const target = new URL(link.href);
      expect(target.href.split("?")[0]).toBe(endpoint);
      expect(Object.fromEntries(target.searchParams)).toEqual(params);
      if (endpoint.startsWith("https:")) expect(link).toHaveAttribute("target", "_blank");
      else expect(link).not.toHaveAttribute("target");
    }
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeInTheDocument();
  });

  it("uses the directory artwork for Pinterest when the shared page provides no image", () => {
    const url = "https://connect767.com/community#community-post-42";
    render(<ShareMenu title="Connect767 Community" url={url} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    const pinterest = new URL(screen.getByRole("menuitem", { name: "Pinterest" }).href);
    expect(pinterest.searchParams.get("url")).toBe(url);
    expect(pinterest.searchParams.get("media")).toBe(DEFAULT_LISTING_SHARE_COVER.url);
  });

  it("shortens an overlong Bluesky title while preserving the complete link", () => {
    const cluster = "👩🏽‍🎨";
    const url = "https://connect767.com/listings/cafe-cacao?ref=tea%26cake#details";
    render(<ShareMenu title={cluster.repeat(310)} url={url} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    const target = new URL(screen.getByRole("menuitem", { name: "Bluesky" }).href);
    const text = target.searchParams.get("text");
    const titleLength = 300 - url.length - 2;
    expect(text).toBe(`${cluster.repeat(titleLength)}… ${url}`);
    expect(Array.from(new Intl.Segmenter().segment(text))).toHaveLength(300);
  });

  it("sends only the dedicated absolute listing link to WhatsApp", () => {
    const listingPath = "/listings/deejay-pro";
    const whatsAppUrl = `${listingPath}?share=whatsapp`;
    const url = new URL(listingPath, window.location.origin).href;
    render(<ShareMenu title="DeeJay Pro" url={url} whatsAppUrl={whatsAppUrl} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    const whatsapp = new URL(screen.getByRole("menuitem", { name: "WhatsApp" }).href);
    const facebook = new URL(screen.getByRole("menuitem", { name: "Facebook" }).href);
    const telegram = new URL(screen.getByRole("menuitem", { name: "Telegram" }).href);

    expect(whatsapp.origin).toBe("https://wa.me");
    expect(whatsapp.searchParams.get("text")).toBe(new URL(whatsAppUrl, window.location.origin).href);
    expect(facebook.searchParams.get("u")).toBe(url);
    expect(telegram.searchParams.get("url")).toBe(url);
    expect(telegram.searchParams.get("text")).toBe("DeeJay Pro");
  });

  it("opens the mobile sheet outside the page layout and returns focus on close", () => {
    vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: true }));
    try {
      const { container } = render(<ShareMenu title="Connect767 listing plans" url="https://connect767.com/listings/submit" />);
      const trigger = screen.getByRole("button", { name: "Share" });
      fireEvent.click(trigger);

      const menu = screen.getByRole("menu", { name: "Share" });
      const close = screen.getByRole("button", { name: "Close share menu" });
      expect(menu.parentElement?.parentElement).toBe(document.body);
      expect(container).not.toContainElement(menu);
      expect(close).toHaveFocus();

      fireEvent.click(close);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens the native share sheet with the canonical URL and closes the menu on success", async () => {
    const title = "Café & Cacao";
    const url = "https://connect767.com/listings/cafe-cacao";
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    vi.stubGlobal("navigator", { share, canShare });
    render(<ShareMenu title={title} url={url} whatsAppUrl={`${url}?share=whatsapp`} />);

    const trigger = screen.getByRole("button", { name: "Share" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /More apps/ }));

    expect(canShare).toHaveBeenCalledWith({ title, url });
    expect(share).toHaveBeenCalledWith({ title, url });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("keeps the share options usable when native sharing fails", async () => {
    vi.stubGlobal("navigator", {
      share: vi.fn().mockRejectedValue(new DOMException("Sharing blocked", "NotAllowedError")),
    });
    render(<ShareMenu title="Café & Cacao" url="https://connect767.com/listings/cafe-cacao" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /More apps/ }));

    expect(await screen.findByRole("status")).toHaveTextContent("Choose a share option below or copy the link.");
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeInTheDocument();
  });

  it("copies the URL and confirms clipboard success", async () => {
    const url = "https://connect767.com/listings/cafe-cacao?ref=tea%26cake#details";
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("isSecureContext", true);
    render(<ShareMenu title="Café & Cacao" url={url} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy link" }));

    expect(await screen.findByRole("menuitem", { name: "Link copied" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(url);
  });

  it("selects a manual copy field when clipboard access fails", async () => {
    const url = "https://connect767.com/listings/cafe-cacao?ref=tea%26cake#details";
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard blocked"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("isSecureContext", true);
    render(<ShareMenu title="Café & Cacao" url={url} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy link" }));

    const field = await screen.findByRole("textbox", { name: "Copy this link manually" });
    expect(writeText).toHaveBeenCalledWith(url);
    expect(field).toHaveValue(url);
    expect(field).toHaveAttribute("readonly");
    await waitFor(() => {
      expect(field.selectionStart).toBe(0);
      expect(field.selectionEnd).toBe(url.length);
    });
  });

  it("can keep the Share label visible in compact feed actions", () => {
    render(
      <ShareMenu
        title="James Local Fruits"
        url="https://connect767.com/community#community-post-42"
        showLabelOnMobile
      />,
    );

    expect(screen.getByText("Share")).toHaveClass("inline");
  });

  it("keeps an icon-only share action accessible without visible text", () => {
    render(
      <ShareMenu
        title="James Local Fruits"
        url="https://connect767.com/community#community-post-42"
        iconOnly
      />,
    );

    const shareButton = screen.getByRole("button", { name: "Share" });
    expect(shareButton).toHaveAttribute("title", "Share");
    expect(shareButton).not.toHaveTextContent("Share");
  });
});
