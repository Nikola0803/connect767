import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getMyBookings, getMyListings, setBookingArchived } from "../data/repository";
import { useAuth } from "../hooks/useAuth";
import DashboardPage from "./DashboardPage";

vi.mock("../hooks/useAuth", () => ({
  useAuth: vi.fn(),
}));

vi.mock("../components/dashboard/VendorProductsPanel", () => ({
  default: () => <h2>Storefront</h2>,
}));

vi.mock("../data/repository", async (importOriginal) => ({
  ...await importOriginal(),
  getMyAccountOrders: vi.fn().mockResolvedValue({ orders: [], hasMore: false }),
  getMyBookings: vi.fn(),
  getMyListings: vi.fn(),
  setBookingArchived: vi.fn(),
}));

function selectSection(hash) {
  act(() => {
    window.history.replaceState(null, "", `/${hash}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

beforeEach(() => {
  vi.mocked(useAuth).mockReset().mockReturnValue({ isAuthenticated: false });
  vi.mocked(getMyListings).mockReset().mockResolvedValue([]);
  vi.mocked(getMyBookings).mockReset().mockResolvedValue([]);
  vi.mocked(setBookingArchived).mockReset();
});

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

it("archives only eligible bookings and keeps paid history and payout actions available until restored", async () => {
  vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "owner@example.com" });
  vi.mocked(getMyListings).mockResolvedValue([
    { id: 7, slug: "sample-listing", title: "Sample Listing", bookingEnabled: false },
  ]);

  let bookings = [
    {
      id: 41,
      listingTitle: "Sample Listing",
      name: "Past customer",
      status: "confirmed",
      preferredDate: "2020-08-10",
      preferredTime: "11:00",
      durationMinutes: 30,
      archived: false,
      canArchive: true,
      paymentStatus: "paid",
      amountCents: 5000,
      ownerPayoutAmountCents: 4500,
      ownerPayoutStatus: "pending",
    },
    {
      id: 42,
      listingTitle: "Sample Listing",
      name: "Future customer",
      status: "confirmed",
      preferredDate: "2999-08-10",
      preferredTime: "11:00",
      durationMinutes: 30,
      archived: false,
      canArchive: false,
    },
  ];
  vi.mocked(getMyBookings).mockImplementation(async () => bookings);
  vi.mocked(setBookingArchived).mockImplementation(async (id, archived) => {
    bookings = bookings.map((booking) => booking.id === id
      ? { ...booking, archived, canArchive: !archived }
      : booking);
    return { id, archived, canArchive: !archived };
  });

  selectSection("#bookings-rentals");
  render(
    <MemoryRouter initialEntries={["/dashboard#bookings-rentals"]}>
      <DashboardPage />
    </MemoryRouter>,
  );

  const history = await screen.findByRole("group", { name: "Booking history" });
  expect(within(history).getByRole("button", { name: "Current bookings" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("heading", { name: /future customer/i })).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Archive booking" })).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Archive booking" }));
  const archived = await within(history).findByRole("button", { name: "Archived (1)" });
  expect(vi.mocked(setBookingArchived)).toHaveBeenNthCalledWith(1, 41, true);
  expect(screen.queryByRole("heading", { name: /past customer/i })).not.toBeInTheDocument();

  fireEvent.click(archived);
  expect(archived).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("heading", { name: /past customer/i })).toBeVisible();
  expect(screen.getByRole("button", { name: "Cash out $45.00" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: /future customer/i })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Restore booking" }));
  expect(await within(history).findByRole("button", { name: "Archived (0)" })).toBeVisible();
  expect(vi.mocked(setBookingArchived)).toHaveBeenNthCalledWith(2, 41, false);

  fireEvent.click(within(history).getByRole("button", { name: "Current bookings" }));
  expect(await screen.findByRole("heading", { name: /past customer/i })).toBeVisible();
  expect(screen.getByRole("button", { name: "Archive booking" })).toBeVisible();
});
