import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import ListingDetailPage from "./ListingDetailPage";
import { getListingBySlug, getListings } from "../data/repository";
import { rememberRecentlyViewed } from "../lib/recentlyViewed";

vi.mock("../data/repository", () => ({ getListingBySlug: vi.fn(), getListings: vi.fn() }));
vi.mock("../lib/recentlyViewed", () => ({ rememberRecentlyViewed: vi.fn() }));
vi.mock("../components/ListingProfile", () => ({
  default: ({ data }) => <><h1>{data.title}</h1><p>{data.description}</p></>,
}));

const fullProfile = { slug: "roseau-studio", title: "Roseau Studio", description: "Full profile details." };

function renderProfile() {
  return render(
    <MemoryRouter initialEntries={["/listings/roseau-studio"]}>
      <Link to="/listings/castle-studio">Next listing</Link>
      <Routes><Route path="/listings/:slug" element={<ListingDetailPage />} /></Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(getListingBySlug).mockReset();
  vi.mocked(getListings).mockReset().mockResolvedValue([]);
  vi.mocked(rememberRecentlyViewed).mockClear();
});

it("renders a full profile without waiting for or requesting the directory", async () => {
  vi.mocked(getListingBySlug).mockResolvedValue(fullProfile);
  vi.mocked(getListings).mockReturnValue(new Promise(() => {}));

  renderProfile();
  expect(await screen.findByRole("heading", { name: "Roseau Studio" })).toBeVisible();
  expect(screen.getByText("Full profile details.")).toBeVisible();
  expect(getListingBySlug).toHaveBeenCalledExactlyOnceWith("roseau-studio");
  expect(getListings).not.toHaveBeenCalled();
  await waitFor(() => expect(rememberRecentlyViewed).toHaveBeenCalledWith(expect.objectContaining({ slug: "roseau-studio", title: "Roseau Studio" })));
});

it("uses the directory summary only when the full profile is unavailable", async () => {
  vi.mocked(getListingBySlug).mockResolvedValue(null);
  vi.mocked(getListings).mockResolvedValue([{ ...fullProfile, category: "Services", reviews: "(2)" }]);

  renderProfile();
  expect(await screen.findByRole("heading", { name: "Roseau Studio" })).toBeVisible();
  expect(screen.getByText(/Full profile details for this business haven't been added yet/)).toBeVisible();
  expect(getListings).toHaveBeenCalledOnce();
});

it("shows the not-found page when there is no full profile or summary", async () => {
  vi.mocked(getListingBySlug).mockResolvedValue(null);

  renderProfile();
  expect(await screen.findByRole("heading", { name: "Listing not found" })).toBeVisible();
  expect(rememberRecentlyViewed).not.toHaveBeenCalled();
});

it("retries a failed full-profile request", async () => {
  vi.mocked(getListingBySlug).mockRejectedValueOnce(new Error("Server unavailable")).mockResolvedValueOnce(fullProfile);

  renderProfile();
  expect(await screen.findByText("Couldn't load this listing.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("heading", { name: "Roseau Studio" })).toBeVisible();
  expect(getListings).not.toHaveBeenCalled();
});

it("clears the previous profile when navigating to another listing", async () => {
  const nextProfile = { slug: "castle-studio", title: "Castle Studio" };
  let finishLoading;
  vi.mocked(getListingBySlug)
    .mockResolvedValueOnce(fullProfile)
    .mockImplementationOnce(() => new Promise((resolve) => { finishLoading = resolve; }));

  renderProfile();
  expect(await screen.findByRole("heading", { name: "Roseau Studio" })).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Next listing" }));
  expect(screen.queryByRole("heading", { name: "Roseau Studio" })).not.toBeInTheDocument();

  await act(async () => finishLoading(nextProfile));
  expect(screen.getByRole("heading", { name: "Castle Studio" })).toBeVisible();
  expect(rememberRecentlyViewed.mock.calls.map(([listing]) => listing.slug)).toEqual(["roseau-studio", "castle-studio"]);
});
