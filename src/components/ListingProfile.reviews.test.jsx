import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { SavedListingsProvider } from "../hooks/useSavedListings";
import { mapListingCpt, mapListingDetail } from "../lib/mappers";
import ListingProfile from "./ListingProfile";

vi.mock("./ListingProducts", () => ({ default: () => null }));

function renderReviews(acf) {
  const record = { slug: "sample-listing", title: "Sample Listing", acf };
  render(
    <MemoryRouter>
      <SavedListingsProvider>
        <ListingProfile data={mapListingDetail(record)} />
      </SavedListingsProvider>
    </MemoryRouter>,
  );
  return within(screen.getByRole("heading", { name: /Reviews/ }).closest("section"));
}

it("shows the same legacy review total as directory cards when review details are absent", () => {
  const acf = { rating: "5", review_count: "6", reviews: [] };
  const card = mapListingCpt({ slug: "sample-listing", title: "Sample Listing", acf });
  expect(card).toMatchObject({ rating: "5", reviewCount: 6, reviews: "(6)" });

  const reviews = renderReviews(acf);
  expect(reviews.getByRole("heading", { name: "Reviews (6)" })).toBeInTheDocument();
  expect(reviews.getByText("5")).toBeInTheDocument();
  expect(reviews.getByText("Individual reviews are unavailable.")).toBeInTheDocument();
  expect(reviews.queryByText(/No reviews yet/)).not.toBeInTheDocument();
});

it("keeps the first-review invitation when no reviews are recorded", () => {
  const reviews = renderReviews({ reviews: [] });
  expect(reviews.getByRole("heading", { name: "Reviews (0)" })).toBeInTheDocument();
  expect(reviews.getByText(/No reviews yet/)).toBeInTheDocument();
});

it("displays written reviews when the listing provides them", () => {
  const reviews = renderReviews({
    rating: "4.5",
    review_count: 2,
    reviews: [
      { name: "Visitor One", stars: 5, text: "A comfortable stay." },
      { name: "Visitor Two", stars: 4, text: "A helpful host." },
    ],
  });
  expect(reviews.getByRole("heading", { name: "Reviews (2)" })).toBeInTheDocument();
  expect(reviews.getByText("A comfortable stay.")).toBeInTheDocument();
  expect(reviews.getByText("A helpful host.")).toBeInTheDocument();
});
