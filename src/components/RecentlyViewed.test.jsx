import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as config from "../lib/config";
import { wpClient } from "../lib/apiClient";
import { DEFAULT_LISTING_COVER } from "../lib/listingCover";
import { rememberRecentlyViewed } from "../lib/recentlyViewed";
import { NetworkContext } from "./network/useNetwork";
import RecentlyViewed from "./RecentlyViewed";

describe("recently viewed listing covers", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("offers Follow on saved and older directory cards while keeping shop links separate", async () => {
    vi.spyOn(config, "isLiveApi", "get").mockReturnValue(true);
    const lookup = vi.spyOn(wpClient, "get").mockResolvedValue([{ slug: "studio", id: 22 }]);
    const network = {
      available: true, ready: true, authenticated: true, loadStatus: vi.fn(),
      statuses: {
        11: { data: { canFollow: true } },
        22: { data: { canFollow: true, viewerFollowing: true } },
      },
    };
    rememberRecentlyViewed({ type: "listing", slug: "tours", id: 11, title: "Tours" });
    rememberRecentlyViewed({ type: "listing", slug: "studio", title: "Studio" });
    rememberRecentlyViewed({ type: "product", slug: "shirt", title: "Shirt" });
    render(
      <NetworkContext.Provider value={network}><RecentlyViewed /></NetworkContext.Provider>,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByRole("button", { name: "Follow" })).toBeVisible();
    expect(await screen.findByRole("button", { name: "Following" })).toBeVisible();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith("/listing", { slug: "studio", _fields: "id,slug" });
    expect(screen.getByRole("link", { name: /View product/ })).toHaveAttribute("href", "/shop/shirt");
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("shows the directory fallback for an older entry saved without a cover", () => {
    rememberRecentlyViewed({ type: "listing", slug: "techda", title: "TechdA", image: "" });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    expect(screen.getByRole("link", { name: /TechdA/ })).toHaveAttribute("href", "/listings/techda");
    expect(screen.getByTestId("recent-listing-card").querySelector("img")).toHaveAttribute("src", DEFAULT_LISTING_COVER.url);
  });

  it("uses the fallback when a saved cover fails and uses a replacement cover after a revisit", () => {
    const item = { type: "listing", slug: "island-studio", title: "Island Studio" };
    rememberRecentlyViewed({ ...item, image: "/old-cover.jpg" });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    const tile = screen.getByTestId("recent-listing-card");
    expect(screen.getByRole("img", { name: /Island Studio/ })).toHaveAttribute("src", "/old-cover.jpg");
    fireEvent.error(screen.getByRole("img", { name: /Island Studio/ }));
    expect(tile.querySelector("img")).toHaveAttribute("src", DEFAULT_LISTING_COVER.url);

    act(() => rememberRecentlyViewed({ ...item, image: "/new-cover.jpg" }));
    expect(screen.getByRole("img", { name: /Island Studio/ })).toHaveAttribute("src", "/new-cover.jpg");
  });

  it("shows the directory design while keeping the full cover for recently viewed listings", () => {
    rememberRecentlyViewed({
      type: "listing",
      slug: "island-bookkeeper",
      title: "Island Bookkeeper",
      image: "/bookkeeper.jpg",
      badge: "Classified",
      categorySlug: "services",
      industryLabel: "Accounting",
      price: "$$",
      location: "Roseau, Dominica",
      description: "Bookkeeping and accounting support for growing businesses.",
      yearsExperience: "12 years",
      bookingEnabled: true,
      bookingDurationMinutes: 15,
    });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    expect(screen.getByRole("link", { name: /Island Bookkeeper/ })).toHaveAttribute(
      "href",
      "/listings/island-bookkeeper",
    );
    expect(screen.getByText("Roseau, Dominica")).toBeVisible();
    expect(screen.getByText("Accounting")).toBeVisible();
    expect(screen.getByText("12 yrs’ experience")).toBeVisible();
    expect(screen.getByText("Free booking")).toBeVisible();
    expect(screen.getByText("15 min")).toBeVisible();
    expect(screen.queryByText("Bookkeeping and accounting support for growing businesses.")).not.toBeInTheDocument();
    expect(screen.getByText("View profile")).toBeVisible();
    const initialCover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    Object.defineProperty(initialCover, "naturalWidth", { configurable: true, value: 1600 });
    Object.defineProperty(initialCover, "naturalHeight", { configurable: true, value: 900 });
    fireEvent.load(initialCover);
    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    expect(cover).toHaveClass("listing-cover-media", "object-contain");
    expect(cover.closest(".aspect-\\[16\\/9\\]")).toBeInTheDocument();
    expect(cover.closest(".m-2")).toHaveClass("mb-0", "rounded-[1.15rem]");
    expect(screen.getByTestId("recent-listing-card")).toBeVisible();
  });
});
