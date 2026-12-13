import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    expect(screen.getByRole("img", { name: /Island Studio/ })).toHaveAttribute("src", "/old-cover.jpg");
    fireEvent.error(screen.getByRole("img", { name: /Island Studio/ }));
    expect(tile.querySelector("img")).toHaveAttribute("src", DEFAULT_LISTING_COVER.url);

    act(() => rememberRecentlyViewed({ ...item, image: "/new-cover.jpg" }));
    expect(screen.getByRole("img", { name: /Island Studio/ })).toHaveAttribute("src", "/new-cover.jpg");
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
    expect(cover.closest(".aspect-\\[16\\/9\\]")).toBeInTheDocument();
    expect(cover.closest(".m-2")).toHaveClass("mb-0", "rounded-[1.15rem]");
    expect(screen.getByTestId("recent-listing-card")).toBeVisible();
  });

  it("refreshes stale listing fields from the current directory profile", async () => {
    rememberRecentlyViewed({
      type: "listing",
      slug: "sia-innovations-zb-v",
      title: "Sia Innovations zb.V",
      location: "",
      image: "/old-cover.jpg",
    });

    const loadListing = async () => ({
      slug: "sia-innovations-zb-v",
      title: "Sia Innovations zb.V",
      location: "Colebay, St.Maarten",
      image: "/current-cover.jpg",
      categorySlug: "services",
      industryLabel: "Construction",
      price: "$$",
    });

    render(<RecentlyViewed loadListing={loadListing} />, { wrapper: MemoryRouter });

    await waitFor(() => {
      expect(screen.getByText("Colebay, St.Maarten")).toBeVisible();
    });
    expect(screen.queryByText("Location available on profile")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Sia Innovations/ })).toHaveAttribute(
      "src",
      "/current-cover.jpg",
    );
  });

  it("shows the entire shop image without changing the recent card frame size", () => {
    rememberRecentlyViewed({
      type: "product",
      slug: "supportive-sports-bra",
      title: "Full Coverage Supportive Sports Bra",
      image: "/full-product-image.jpg",
    });

    render(<RecentlyViewed />, { wrapper: MemoryRouter });

    const frame = screen.getByTestId("recent-product-image-frame");
    const image = screen.getByTestId("recent-product-image");
    expect(frame).toHaveClass("aspect-[16/9]", "m-2", "mb-0");
    expect(image).toHaveClass("object-contain", "object-center", "max-h-full", "max-w-full");
    expect(image).not.toHaveClass("object-cover", "scale-110", "group-hover:scale-[1.02]");
    expect(screen.getByRole("link", { name: /Full Coverage Supportive Sports Bra/ })).toHaveAttribute(
      "href",
      "/shop/supportive-sports-bra",
    );
  });
});
