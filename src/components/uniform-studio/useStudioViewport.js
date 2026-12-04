import { useEffect, useRef, useState } from "react";

const COMPACT_STUDIO = "(max-width: 1279.98px)";

export default function useStudioViewport() {
  const shellRef = useRef(null);
  const [compact, setCompact] = useState(() => window.matchMedia?.(COMPACT_STUDIO).matches || false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.(COMPACT_STUDIO);
    const viewport = window.visualViewport;
    let layoutWidth = 0;
    let unobscuredHeight = 0;
    let showingKeyboard = false;
    const update = () => {
      setCompact(Boolean(media?.matches));
      // A pinch shrinks the visual viewport too. Leave the workspace geometry
      // alone so browser magnification does not rearrange the Studio.
      if (Math.abs((viewport?.scale || 1) - 1) > 0.01) return;

      const height = viewport?.height || window.innerHeight;
      if (layoutWidth !== window.innerWidth) {
        layoutWidth = window.innerWidth;
        unobscuredHeight = window.innerHeight;
        showingKeyboard = false;
      }
      // Layout viewport height handles overlay keyboards. The previous
      // unoccluded height covers browsers that resize the layout as well.
      const availableHeight = Math.max(unobscuredHeight, window.innerHeight);
      const editing = document.activeElement?.matches("input, textarea, select, [contenteditable=true]");
      const minimumOcclusion = Math.min(140, Math.max(80, availableHeight * 0.15));
      showingKeyboard = Boolean(media?.matches && (editing || showingKeyboard) && availableHeight - height > minimumOcclusion);
      if (!showingKeyboard) unobscuredHeight = window.innerHeight;

      shellRef.current?.style.setProperty("--studio-viewport-height", `${height}px`);
      shellRef.current?.style.setProperty("--studio-viewport-top", `${showingKeyboard ? viewport?.offsetTop || 0 : 0}px`);
      // Retain the compact keyboard layout while focus moves to Send/Close.
      // Reflowing on focusout can move that button between touchstart and click.
      setKeyboardOpen(showingKeyboard);
    };
    update();
    media?.addEventListener?.("change", update);
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      media?.removeEventListener?.("change", update);
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
    };
  }, []);
  return { shellRef, compact, keyboardOpen };
}
