import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CustomerBookingsPage from "./CustomerBookingsPage";
import { NetworkContext } from "../components/network/useNetwork";
import {
  cancelCustomerBooking,
  cancelCustomerBookingReminder,
  getBookingNotificationConfig,
  getCustomerBooking,
  getCustomerBookingNotifications,
  getCustomerBookings,
  getCustomerReminderDefaults,
  saveCustomerBookingNotifications,
  saveCustomerReminderDefaults,
} from "../data/customerBookings";
import { useAuth } from "../hooks/useAuth";

vi.mock("../lib/config", () => ({ isLiveApi: true, config: {} }));
vi.mock("../hooks/useAuth", () => ({ useAuth: vi.fn() }));
vi.mock("../data/customerBookings", async (importOriginal) => ({
  ...await importOriginal(),
  cancelCustomerBooking: vi.fn(),
  cancelCustomerBookingReminder: vi.fn(),
  getBookingNotificationConfig: vi.fn(),
  getCustomerBooking: vi.fn(),
  getCustomerBookingNotifications: vi.fn(),
  getCustomerBookings: vi.fn(),
  getCustomerReminderDefaults: vi.fn(),
  saveCustomerBookingNotifications: vi.fn(),
  saveCustomerReminderDefaults: vi.fn(),
}));

const preferences = { enabled: false, channels: ["email"], intervals: [60], quietHours: null, timezone: "", events: [] };
const booking = {
  id: 23,
  listingTitle: "Island consulting",
  listingSlug: "island-consulting",
  status: "confirmed",
  preferredDate: "2099-05-20",
  preferredTime: "10:00",
  startUtc: "2099-05-20T14:00:00Z",
  endUtc: "2099-05-20T14:30:00Z",
  timezone: "America/Dominica",
  canCancel: true,
};
const notificationState = {
  preferences,
  inherited: true,
  contact: { email: "example@example.test", emailVerified: true },
  history: [{ id: 91, event: "reminder", channel: "email", status: "scheduled", scheduledAt: "2099-05-20T13:00:00Z", canCancel: true }],
};

function CurrentLocation() {
  const { pathname, search, hash } = useLocation();
  return <output aria-label="Current location">{pathname + search + hash}</output>;
}

function renderPage(url, network = null) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <NetworkContext.Provider value={network}><CustomerBookingsPage /></NetworkContext.Provider>
      <CurrentLocation />
    </MemoryRouter>,
  );
}

describe("Customer booking management", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: false, email: null });
    vi.mocked(getBookingNotificationConfig).mockResolvedValue({
      channels: [{ id: "email", label: "Email" }, { id: "in_app", label: "Connect767 in-app", requiresAccount: true }],
      intervals: [30, 60, 1440],
      maxIntervals: 3,
      defaults: preferences,
    });
    vi.mocked(getCustomerBooking).mockResolvedValue(booking);
    vi.mocked(getCustomerBookings).mockResolvedValue({ bookings: [booking] });
    vi.mocked(getCustomerBookingNotifications).mockResolvedValue(notificationState);
    vi.mocked(getCustomerReminderDefaults).mockResolvedValue({ preferences });
    vi.mocked(saveCustomerReminderDefaults).mockResolvedValue({ preferences });
  });

  it("uses the guest capability only for private requests and allows canceling an individual reminder", async () => {
    vi.mocked(cancelCustomerBookingReminder).mockResolvedValue({
      ...notificationState,
      history: [{ ...notificationState.history[0], status: "canceled", canCancel: false }],
    });
    renderPage("/my-bookings#booking=23&token=guest-capability");
    expect(await screen.findByRole("heading", { name: "Island consulting" })).toBeInTheDocument();
    expect(screen.getByLabelText("Current location")).toHaveTextContent(/^\/my-bookings$/);
    expect(getCustomerBooking).toHaveBeenCalledWith("23", "guest-capability");
    expect(await screen.findByText("Verified")).toBeInTheDocument();
    expect(getCustomerBookingNotifications).toHaveBeenCalledWith(23, "guest-capability");
    expect(getCustomerBookings).not.toHaveBeenCalled();
    expect(screen.queryByRole("checkbox", { name: "Connect767 in-app" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Cancel reminder/ }));
    expect(await screen.findByText("Reminder canceled.")).toBeInTheDocument();
    expect(cancelCustomerBookingReminder).toHaveBeenCalledWith(23, 91, "guest-capability");
    expect(cancelCustomerBooking).not.toHaveBeenCalled();
  });

  it("loads upcoming bookings and saves signed-in account defaults separately", async () => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "example@example.test" });
    renderPage("/my-bookings");
    expect(await screen.findByRole("heading", { name: "Upcoming bookings" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Island consulting/ })).toHaveAttribute("href", "/my-bookings?booking=23");
    expect(screen.queryByRole("heading", { name: "Booking settings" })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Send optional reminders" }));
    fireEvent.click(screen.getByRole("button", { name: "Save account preferences" }));
    expect(await screen.findByText("Account preferences saved.")).toBeInTheDocument();
    expect(saveCustomerReminderDefaults).toHaveBeenCalledWith({ ...preferences, enabled: true });
    expect(saveCustomerBookingNotifications).not.toHaveBeenCalled();
  });

  it("shows listing booking settings alongside an owner's upcoming bookings", async () => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "owner@example.test" });
    const enable = vi.fn();
    renderPage("/my-bookings", {
      available: true,
      authenticated: true,
      ready: true,
      actorId: 42,
      enable,
      profiles: [
        { id: 41, slug: "castle-studio", title: "Castle Studio" },
        { id: 42, slug: "roseau-studio", title: "Roseau Studio" },
      ],
    });
    expect(enable).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { level: 1, name: "My Bookings" })).toBeInTheDocument();
    const settings = screen.getAllByRole("link", { name: /^Edit booking settings for / });
    expect(settings.map((link) => link.getAttribute("href"))).toEqual([
      "/listings/roseau-studio/edit?quickEdit=bookings&from=bookings",
      "/listings/castle-studio/edit?quickEdit=bookings&from=bookings",
    ]);
    expect(await screen.findByRole("heading", { name: "Upcoming bookings" })).toBeInTheDocument();
  });

  it("does not request a booking when just its reference is present without authorization", async () => {
    renderPage("/my-bookings?booking=23");
    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login?redirect=%2Fmy-bookings%3Fbooking%3D23");
    await waitFor(() => expect(getBookingNotificationConfig).toHaveBeenCalled());
    expect(getCustomerBooking).not.toHaveBeenCalled();
    expect(getCustomerBookingNotifications).not.toHaveBeenCalled();
  });
});
