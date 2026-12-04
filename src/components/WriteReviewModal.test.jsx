import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { submitReview } from "../data/repository";
import { WriteReviewButton } from "./WriteReviewModal";

vi.mock("../data/repository", () => ({ submitReview: vi.fn().mockResolvedValue({}) }));

it("moves focus into the review, keeps it in the dialog, and returns it on Escape", () => {
  render(<WriteReviewButton listingSlug="sample" listingTitle="Sample business" />);
  const trigger = screen.getByRole("button", { name: "Write a Review" });
  fireEvent.click(trigger);

  const review = screen.getByRole("dialog", { name: "Review Sample business" });
  const close = within(review).getByRole("button", { name: "Close review" });
  const submit = within(review).getByRole("button", { name: "Submit Review" });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
  expect(submit).toHaveFocus();
  fireEvent.keyDown(submit, { key: "Escape" });
  expect(trigger).toHaveFocus();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("submits a review using the labeled star controls", async () => {
  render(<WriteReviewButton listingSlug="sample" listingTitle="Sample business" />);
  fireEvent.click(screen.getByRole("button", { name: "Write a Review" }));
  const rating = screen.getByRole("button", { name: "4 stars" });
  fireEvent.click(rating);
  expect(rating).toHaveAttribute("aria-pressed", "true");
  fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Sample visitor" } });
  fireEvent.change(screen.getByLabelText(/Your review/), { target: { value: "Helpful service." } });
  fireEvent.click(screen.getByRole("button", { name: "Submit Review" }));

  expect(await screen.findByText("Review submitted!")).toBeInTheDocument();
  expect(submitReview).toHaveBeenCalledWith("sample", {
    rating: 4,
    name: "Sample visitor",
    text: "Helpful service.",
  });
});
