import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import DirectoryPage from "./DirectoryPage";
import { getListings } from "../data/repository";
import { DIRECTORY_FRESH_MS, LISTING_PUBLISHED, notifyListingPublished } from "../lib/requestCache";

vi.mock("../components/DirectoryListingCard", () => ({
  default: ({ listing }) => <article data-testid="directory-card">{listing.title}</article>,
}));

vi.mock("../data/repository", () => ({
  getDirectoryCategories: vi.fn(async () => [
    { slug: "all", label: "All Categories" },
  ]),
  getListings: vi.fn(async () => [
    {
      id: 1,
      slug: "older-premium-listing",
      title: "Older Premium Listing",
      dateCreated: "2026-09-01T12:00:00Z",
      price: "$$$",
      rating: "5",
      reviewCount: 30,
    },
    {
      id: 2,
      slug: "newest-budget-listing",
      title: "Newest Budget Listing",
      dateCreated: "2026-11-24T12:00:00Z",
      price: "$",
      rating: "3",
      reviewCount: 2,
    },
  ]),
}));

function cardTitles() {
  return screen.getAllByTestId("directory-card").map((card) => card.textContent);
}

describe("DirectoryPage publication updates", () => {
  const published = { id: 3, title: "Just Published", slug: "just-published", price: "$" };

  it("updates an open directory without resetting sort or accepting a late response", async () => {
    render(<MemoryRouter initialEntries={["/listings"]}><DirectoryPage /></MemoryRouter>);
    await screen.findAllByTestId("directory-card");
    const sort = screen.getByRole("combobox", { name: "Sort" });
    fireEvent.change(sort, { target: { value: "price-high" } });
    let finish;
    getListings.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    act(() => { notifyListingPublished({ status: "publish" }); });
    expect(cardTitles()).toEqual(["Older Premium Listing", "Newest Budget Listing"]);
    getListings.mockResolvedValueOnce([published]);
    act(() => { notifyListingPublished({ listingStatus: "publish" }); });
    await screen.findByText("Just Published");
    await act(async () => { finish([]); });
    expect(cardTitles()).toEqual(["Just Published"]);
    expect(sort).toHaveValue("price-high");
  });

  it("waits for a hidden tab to return and coalesces cross-tab notifications", async () => {
    getListings.mockClear();
    render(<MemoryRouter initialEntries={["/listings"]}><DirectoryPage /></MemoryRouter>);
    await screen.findAllByTestId("directory-card");
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    try {
      for (const newValue of ["1", "2"]) {
        fireEvent(window, new StorageEvent("storage", { key: LISTING_PUBLISHED, newValue }));
      }
      expect(getListings).toHaveBeenCalledTimes(1);
      getListings.mockResolvedValueOnce([published]);
      hidden.mockReturnValue(false);
      fireEvent(document, new Event("visibilitychange"));
      fireEvent(window, new Event("focus"));
      await screen.findByText("Just Published");
      expect(getListings).toHaveBeenCalledTimes(2);
    } finally {
      hidden.mockRestore();
    }
  });

  it("checks for publication from other devices when returning after the freshness window", async () => {
    getListings.mockClear();
    render(<MemoryRouter initialEntries={["/listings"]}><DirectoryPage /></MemoryRouter>);
    await screen.findAllByTestId("directory-card");
    fireEvent(window, new Event("focus"));
    expect(getListings).toHaveBeenCalledTimes(1);
    const later = Date.now() + DIRECTORY_FRESH_MS;
    const clock = vi.spyOn(Date, "now").mockReturnValue(later);
    try {
      getListings.mockResolvedValueOnce([published]);
      fireEvent(window, new Event("focus"));
      await screen.findByText("Just Published");
      expect(getListings).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });
});

describe("DirectoryPage sorting", () => {
  it("defaults to Newest and reorders the visible cards when another option is selected", async () => {
    render(<MemoryRouter initialEntries={["/listings"]}><DirectoryPage /></MemoryRouter>);

    const sort = await screen.findByRole("combobox", { name: "Sort" });
    await waitFor(() => expect(screen.getAllByTestId("directory-card")).toHaveLength(2));

    expect(sort).toHaveValue("newest");
    expect(cardTitles()).toEqual(["Newest Budget Listing", "Older Premium Listing"]);

    fireEvent.change(sort, { target: { value: "price-high" } });
    expect(sort).toHaveValue("price-high");
    expect(cardTitles()).toEqual(["Older Premium Listing", "Newest Budget Listing"]);
  });

  it("keeps focus inside the mobile sheet and releases scrolling on close or resize", async () => {
    const desktop = new EventTarget();
    vi.stubGlobal("matchMedia", () => desktop);
    try {
      render(<MemoryRouter initialEntries={["/listings"]}><DirectoryPage /></MemoryRouter>);
      const filters = screen.getByRole("button", { name: "Filters" });
      fireEvent.click(filters);
      const sheet = screen.getByRole("dialog", { name: "Directory filters" });
      const close = within(sheet).getByRole("button", { name: "Close filters" });
      const apply = within(sheet).getByRole("button", { name: /^Show .* results$/ });
      expect(close).toHaveFocus();
      expect(document.body.style.overflow).toBe("hidden");
      fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
      expect(apply).toHaveFocus();
      fireEvent.keyDown(apply, { key: "Escape" });
      expect(filters).toHaveFocus();
      expect(document.body.style.overflow).toBe("");
      fireEvent.click(filters);
      act(() => desktop.dispatchEvent(Object.assign(new Event("change"), { matches: true })));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "All Categories" })).toHaveFocus();
      expect(document.body.style.overflow).toBe("");
      expect(await screen.findAllByTestId("directory-card")).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
