import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ShareMenu from "./ShareMenu";

describe("ShareMenu", () => {
  it("offers the complete web sharing menu for every listing profile", () => {
    render(<ShareMenu title="James Local Fruits" url="https://connect767.com/listings/james-local-fruits" />);

    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    const destinations = [
      "WhatsApp",
      "Facebook",
      "X / Twitter",
      "LinkedIn",
      "Threads",
      "Bluesky",
      "Telegram",
      "Reddit",
      "Pinterest",
      "Email",
      "Text message",
    ];

    destinations.forEach((name) => {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    });
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeInTheDocument();
  });

  it("includes the listing title and URL in share destinations", () => {
    const url = "https://connect767.com/listings/james-local-fruits";
    render(<ShareMenu title="James Local Fruits" url={url} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    const whatsapp = new URL(screen.getByRole("menuitem", { name: "WhatsApp" }).href);
    expect(whatsapp.searchParams.get("text")).toBe(`James Local Fruits ${url}`);
    expect(screen.getByRole("menuitem", { name: "Telegram" })).toHaveAttribute(
      "href",
      expect.stringContaining(encodeURIComponent(url)),
    );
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
