import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getMyBookings, getMyListings, setBookingArchived } from "../data/repository";
import { getBookingNotificationConfig } from "../data/customerBookings";
import {
  cancelOwnerBookingReminder,
  getOwnerBookingNotifications,
  getOwnerListingNotificationPreferences,
  saveOwnerListingNotificationPreferences,
} from "../data/ownerBookingNotifications";
import { useAuth } from "../hooks/useAuth";
import DashboardPage from "./DashboardPage";

vi.mock("../hooks/useAuth", () => ({
  useAuth: vi.fn(),
}));

vi.mock("../components/dashboard/VendorProductsPanel", () => ({
  default: () => <h2>Storefront</h2>,
}));

vi.mock("../data/customerBookings", () => ({ getBookingNotificationConfig: vi.fn() }));
vi.mock("../data/ownerBookingNotifications", () => ({
  cancelOwnerBookingReminder: vi.fn(),
  getOwnerBookingNotifications: vi.fn(),
  getOwnerListingNotificationPreferences: vi.fn(),
  saveOwnerListingNotificationPreferences: vi.fn(),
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
  vi.mocked(getBookingNotificationConfig).mockReset().mockResolvedValue(null);
  vi.mocked(getOwnerListingNotificationPreferences).mockReset();
  vi.mocked(saveOwnerListingNotificationPreferences).mockReset();
  vi.mocked(getOwnerBookingNotifications).mockReset();
  vi.mocked(cancelOwnerBookingReminder).mockReset();
});

afterEach(() => window.history.replaceState(null, "", "/"));

it("offers creation when no draft exists and direct payment resume when there is one unfinished listing", async () => {
  vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "owner@example.test" });
  const empty = render(<MemoryRouter initialEntries={["/dashboard"]}><DashboardPage /></MemoryRouter>);
  await screen.findByText("No listings yet");
  expect(screen.getByRole("link", { name: "Create Your Listing" })).toHaveAttribute("href", "/listings/submit");
  empty.unmount();

  vi.mocked(getMyListings).mockResolvedValue([{ id: 21, title: "Garden Studio", status: "draft", draftStage: "payment" }]);
  render(<MemoryRouter initialEntries={["/dashboard"]}><DashboardPage /></MemoryRouter>);
  const resume = await screen.findByRole("link", { name: "Resume My Listing" });
  expect(resume).toHaveAttribute("href", "/listings/submit?savedDraft=21");
  expect(screen.getByText("4 of 5 steps complete")).toBeVisible();
  expect(screen.getByText("Remaining: Classified payment")).toBeVisible();
});

it("shows the verified term end only for dated Classified plans", async () => {
  vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "owner@example.test" });
  const listing = { status: "publish", tier: "Classified", draftStage: "" };
  const expires = "2028-03-10T13:00:00+00:00";
  vi.mocked(getMyListings).mockResolvedValue([
    { ...listing, id: 21, slug: "studio", title: "Studio", classifiedExpiresAt: expires },
    { ...listing, id: 22, slug: "market", title: "Market" },
    { ...listing, id: 23, slug: "tours", title: "Tours", tier: "Free", classifiedExpiresAt: expires },
  ]);
  render(<MemoryRouter initialEntries={["/dashboard"]}><DashboardPage /></MemoryRouter>);
  const term = await screen.findByText(/Classified ends/);
  expect(term.querySelector("time")).toHaveAttribute("datetime", expires);
  expect(term).toHaveTextContent("No automatic charge.");
});

it("lets the owner choose which unfinished listing to resume", async () => {
  vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "owner@example.test" });
  vi.mocked(getMyListings).mockResolvedValue([
    { id: 21, title: "Garden Studio", status: "draft", draftStage: "payment" },
    { id: 22, title: "Market Co-op", status: "pending", draftStage: "contact" },
  ]);
  render(<MemoryRouter initialEntries={["/dashboard"]}><DashboardPage /></MemoryRouter>);
  expect(await screen.findByRole("link", { name: "Resume My Listing" })).toHaveAttribute("href", "#listing-drafts");
  expect(screen.getByRole("link", { name: "Resume Garden Studio" })).toHaveAttribute("href", "/listings/submit?savedDraft=21");
  expect(screen.getByRole("link", { name: "Resume Market Co-op" })).toHaveAttribute("href", "/listings/submit?savedDraft=22");
});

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

it("saves independent listing defaults and cancels only a selected reminder", async () => {
  const defaults = {
    enabled: false,
    channels: ["email"],
    intervals: [1440],
    quietHours: null,
    timezone: "",
    events: ["requested"],
  };
  vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "owner@example.com" });
  vi.mocked(getBookingNotificationConfig).mockResolvedValue({
    channels: [{ id: "email", label: "Email" }, { id: "in_app", label: "Connect767" }],
    maxIntervals: 4,
    intervals: [1440, 60, 30, 15],
    eventOptions: [{ id: "requested", label: "New booking requests" }],
    defaults,
  });
  vi.mocked(getMyListings).mockResolvedValue([
    { id: 7, slug: "first-listing", title: "First Listing", bookingEnabled: true },
    { id: 9, slug: "second-listing", title: "Second Listing", bookingEnabled: true },
  ]);
  vi.mocked(getMyBookings).mockResolvedValue([
    { id: 41, name: "Confirmed customer", listingTitle: "First Listing", status: "confirmed", startUtc: "2999-08-10T15:00:00Z" },
    { id: 42, name: "Pending customer", listingTitle: "Second Listing", status: "pending", startUtc: "2999-08-10T15:00:00Z" },
  ]);
  vi.mocked(getOwnerListingNotificationPreferences).mockResolvedValue({ preferences: defaults });
  vi.mocked(saveOwnerListingNotificationPreferences).mockImplementation(async (id, preferences, bookingTimezone) => ({ preferences, bookingTimezone }));
  const row = { id: 111, channel: "email", event: "reminder", status: "scheduled", scheduledAt: "2999-08-10T14:30:00Z", canCancel: true };
  const bookingNotifications = { preferences: defaults, inherited: true, history: [row] };
  vi.mocked(getOwnerBookingNotifications).mockResolvedValue(bookingNotifications);
  vi.mocked(cancelOwnerBookingReminder).mockResolvedValue({
    ...bookingNotifications,
    history: [{ ...row, status: "canceled", canCancel: false }],
  });

  selectSection("#bookings-rentals");
  render(
    <MemoryRouter initialEntries={["/dashboard#bookings-rentals"]}>
      <DashboardPage />
    </MemoryRouter>,
  );

  await screen.findByRole("heading", { name: "Booking Notifications & Reminders" });
  fireEvent.click(screen.getByText("Listing notification defaults"));
  fireEvent.change(await screen.findByLabelText("Listing"), { target: { value: "9" } });
  fireEvent.click(await screen.findByRole("checkbox", { name: "Send optional reminders" }));
  fireEvent.change(screen.getByLabelText("Listing booking time zone"), { target: { value: "America/Dominica" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Connect767" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "30 minutes" }));
  fireEvent.change(screen.getByLabelText("Custom interval"), { target: { value: "3" } });
  fireEvent.click(screen.getByRole("button", { name: "Add interval" }));
  fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
  await screen.findByText("Notification preferences saved.");
  expect(saveOwnerListingNotificationPreferences).toHaveBeenCalledWith(9, {
    ...defaults, enabled: true, channels: ["email", "in_app"], intervals: [1440, 180, 30],
  }, "America/Dominica");

  fireEvent.click(screen.getByRole("button", { name: "Upcoming confirmed" }));
  expect(screen.queryByRole("heading", { name: /pending customer/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Notifications and reminder history"));
  const cancel = await screen.findByRole("button", { name: /Cancel reminder for/i });
  fireEvent.click(cancel);
  expect(await screen.findByText("Reminder canceled.")).toBeVisible();
  expect(cancelOwnerBookingReminder).toHaveBeenCalledWith(41, 111);
  expect(screen.getByRole("heading", { name: /confirmed customer/i })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Cancel reminder for/i })).not.toBeInTheDocument();
});
