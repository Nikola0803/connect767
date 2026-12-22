import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LISTING_COVER } from "../lib/listingCover";
import { rememberRecentlyViewed } from "../lib/recentlyViewed";
import RecentlyViewed from "./RecentlyViewed";

describe("recently viewed image frames", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("keeps the directory's 4:3 frame for products with and without photos", () => {
    rememberRecentlyViewed({ type: "product", slug: "island-tote", title: "Island Tote", image: "/tote.jpg" });
    rememberRecentlyViewed({ type: "product", slug: "beach-hat", title: "Beach Hat", image: "" });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    const product = screen.getByRole("link", { name: /Island Tote/ });
    expect(product).toHaveAttribute("href", "/shop/island-tote");
    const photo = product.querySelector("img.object-contain");
    expect(photo).toHaveAttribute("src", "/tote.jpg");
    expect(photo.parentElement).toHaveClass("aspect-[4/3]");

    const placeholder = screen.getByRole("link", { name: /Beach Hat/ }).querySelector('[aria-hidden="true"]');
    expect(placeholder).toHaveClass("aspect-[4/3]");
    expect(placeholder.querySelector("img")).toBeNull();
  });

  it("shows the directory fallback for an older entry saved without a cover", () => {
    rememberRecentlyViewed({ type: "listing", slug: "techda", title: "TechdA", image: "" });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    const tile = screen.getByRole("link", { name: /TechdA/ });
    expect(tile).toHaveAttribute("href", "/listings/techda");
    expect(tile.closest("div[data-nosnippet]")).toBeInTheDocument();
    const fallback = screen.getByRole("img", { name: /Connect767 default cover for TechdA/ });
    expect(fallback.parentElement).toHaveClass("aspect-[4/3]");
    expect(fallback.querySelector("img")).toHaveAttribute("src", DEFAULT_LISTING_COVER.url);
  });

  it("uses the fallback when a saved cover fails and uses a replacement cover after a revisit", () => {
    const item = { type: "listing", slug: "island-studio", title: "Island Studio" };
    rememberRecentlyViewed({ ...item, image: "/old-cover.jpg" });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    expect(screen.getByRole("img", { name: /Island Studio/ })).toHaveAttribute("src", "/old-cover.jpg");
    fireEvent.error(screen.getByRole("img", { name: /Island Studio/ }));
    const fallback = screen.getByRole("img", { name: /Connect767 default cover for Island Studio/ });
    expect(fallback.parentElement).toHaveClass("aspect-[4/3]");
    expect(fallback.querySelector("img")).toHaveAttribute("src", DEFAULT_LISTING_COVER.url);

    act(() => rememberRecentlyViewed({ ...item, image: "/new-cover.jpg" }));
    expect(screen.getByRole("img", { name: /Island Studio/ })).toHaveAttribute("src", "/new-cover.jpg");
  });

  it("hides price-level badges without hiding actual booking prices", () => {
    rememberRecentlyViewed({
      type: "listing",
      slug: "island-tours",
      title: "Island Tours",
      price: "$$$",
      bookingEnabled: true,
      bookingPriceCents: 4000,
      bookingDurationMinutes: 60,
    });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    expect(screen.queryByTitle("Price level")).not.toBeInTheDocument();
    expect(screen.queryByText(/^\$+$/)).not.toBeInTheDocument();
    expect(screen.getByText("Book · $40 USD · 60 min")).toBeVisible();
  });

  it("restores a manually positioned listing cover from the visit snapshot", () => {
    rememberRecentlyViewed({
      type: "listing", slug: "studio", title: "Island Studio", image: "/studio.jpg",
      coverFit: "cover", coverPosition: "22% 83%", coverZoom: 1.5,
    });
    render(<RecentlyViewed />, { wrapper: MemoryRouter });
    const cover = screen.getByRole("img", { name: /Island Studio/ });
    expect(cover.parentElement).toHaveClass("aspect-[4/3]");
    expect(cover).toHaveClass("object-cover");
    expect(cover).toHaveStyle({ objectPosition: "22% 83%", transform: "scale(1.5)", transformOrigin: "22% 83%" });
  });

  it("uses a compact directory card with a full, contained cover for recently viewed listings", () => {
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
    });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    expect(screen.getByRole("link", { name: /Island Bookkeeper/ })).toHaveAttribute(
      "href",
      "/listings/island-bookkeeper",
    );
    expect(screen.getByText("Roseau, Dominica")).toBeVisible();
    expect(screen.queryByText("Bookkeeping and accounting support for growing businesses.")).not.toBeInTheDocument();
    expect(screen.getByText("View profile")).toBeVisible();
    const initialCover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    Object.defineProperty(initialCover, "naturalWidth", { configurable: true, value: 1600 });
    Object.defineProperty(initialCover, "naturalHeight", { configurable: true, value: 900 });
    fireEvent.load(initialCover);
    const cover = screen.getByRole("img", { name: /Island Bookkeeper/ });
    expect(cover).toHaveClass("listing-cover-media", "object-contain");
    expect(cover.parentElement).toHaveClass("aspect-[4/3]");
    expect(cover.closest(".m-2")).toHaveClass("mb-0", "rounded-[1.15rem]");
    expect(screen.getByTestId("recent-listing-card")).toBeVisible();
  });
});
