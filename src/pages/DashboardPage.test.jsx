import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import DashboardPage from "./DashboardPage";

vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: false }),
}));

vi.mock("../components/dashboard/VendorProductsPanel", () => ({
  default: () => <h2>Storefront</h2>,
}));

vi.mock("../data/repository", async (importOriginal) => ({
  ...await importOriginal(),
  getMyListings: vi.fn().mockResolvedValue([]),
}));

function selectSection(hash) {
  act(() => {
    window.history.replaceState(null, "", `/${hash}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

afterEach(() => window.history.replaceState(null, "", "/"));

it("keeps booking tools visible under every dashboard section and provides a dedicated Bookings view", async () => {
  render(
    <MemoryRouter initialEntries={["/dashboard?designPreview=1&bookingPreview=1"]}>
      <DashboardPage />
    </MemoryRouter>,
  );
  await screen.findByText("Classic Connect767 T-Shirt");
  const bookingHeading = () => screen.queryByRole("heading", { name: "Bookings & rentals" });
  const editBookingLink = () => screen.queryByRole("link", { name: /edit appointments and bookings/i });

  expect(bookingHeading()).toBeVisible();
  expect(editBookingLink()).toBeVisible();
  expect(screen.getByRole("link", { name: "Manage Plan", exact: true })).toHaveAttribute("href", "/listings/james-local-fruits/edit?managePlan=1");
  expect(screen.queryByRole("button", { name: /more actions/i })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Upgrade or downgrade listing plan" })).toHaveAttribute("href", "/listings/james-local-fruits/edit?managePlan=1");

  for (const hash of ["#my-listings", "#dashboard-storefront", "#shop-orders", "#uniform-orders", "#dashboard-settings"]) {
    selectSection(hash);
    expect(bookingHeading()).toBeVisible();
    expect(editBookingLink()).toBeVisible();
  }

  selectSection("#bookings-rentals");
  expect(bookingHeading()).toBeVisible();
  expect(editBookingLink()).toBeVisible();
  expect(screen.getByRole("link", { name: "Bookings" })).toHaveAttribute("aria-current", "location");
  expect(screen.queryByRole("heading", { name: "Shop orders" })).not.toBeInTheDocument();

  selectSection("#dashboard-overview");
  expect(bookingHeading()).toBeVisible();
  expect(screen.getByRole("heading", { name: "Shop orders" })).toBeVisible();
});
