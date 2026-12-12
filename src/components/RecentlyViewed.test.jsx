import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LISTING_COVER } from "../lib/listingCover";
import { rememberRecentlyViewed } from "../lib/recentlyViewed";
import RecentlyViewed from "./RecentlyViewed";

describe("recently viewed listing covers", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("shows the directory fallback for an older entry saved without a cover", () => {
    rememberRecentlyViewed({ type: "listing", slug: "techda", title: "TechdA", image: "" });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    const tile = screen.getByRole("link", { name: /TechdA/ });
    expect(tile).toHaveAttribute("href", "/listings/techda");
    expect(tile.querySelector("img")).toHaveAttribute("src", DEFAULT_LISTING_COVER.url);
  });

  it("uses the fallback when a saved cover fails and uses a replacement cover after a revisit", () => {
    const item = { type: "listing", slug: "island-studio", title: "Island Studio" };
    rememberRecentlyViewed({ ...item, image: "/old-cover.jpg" });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    const tile = screen.getByRole("link", { name: /Island Studio/ });
    expect(tile.querySelector("img")).toHaveAttribute("src", "/old-cover.jpg");
    fireEvent.error(tile.querySelector("img"));
    expect(tile.querySelector("img")).toHaveAttribute("src", DEFAULT_LISTING_COVER.url);

    act(() => rememberRecentlyViewed({ ...item, image: "/new-cover.jpg" }));
    expect(tile.querySelector("img")).toHaveAttribute("src", "/new-cover.jpg");
  });
});
