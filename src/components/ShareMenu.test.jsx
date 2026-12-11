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
    render(<ShareMenu title="James Local Fruits" url="https://connect767.com/listings/james-local-fruits" />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    expect(screen.getByRole("menuitem", { name: "WhatsApp" })).toHaveAttribute(
      "href",
      expect.stringContaining("James%20Local%20Fruits"),
    );
    expect(screen.getByRole("menuitem", { name: "Telegram" })).toHaveAttribute(
      "href",
      expect.stringContaining(encodeURIComponent("https://connect767.com/listings/james-local-fruits")),
    );
  });

  it("opens the mobile sheet outside the page layout and returns focus on close", () => {
    vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: true }));
    try {
      const { container } = render(<ShareMenu title="Connect767 listing plans" url="https://connect767.com/listings/submit" />);
      const trigger = screen.getByRole("button", { name: "Share" });
      fireEvent.click(trigger);

      const menu = screen.getByRole("menu", { name: "Share" });
      const close = screen.getByRole("button", { name: "Close share menu" });
      expect(menu.parentElement).toBe(document.body);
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
