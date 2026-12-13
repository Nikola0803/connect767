import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BookingForm from "./BookingForm";
import { getBookingNotificationConfig, getCustomerReminderDefaults } from "../data/customerBookings";
import { getCheckoutConfig, getMyListings, submitBooking } from "../data/repository";
import { useAuth } from "../hooks/useAuth";

vi.mock("../hooks/useAuth", () => ({ useAuth: vi.fn() }));
vi.mock("../data/customerBookings", async (importOriginal) => ({
  ...await importOriginal(),
  getBookingNotificationConfig: vi.fn(),
  getCustomerReminderDefaults: vi.fn(),
}));

vi.mock("../data/repository", () => ({
  getCheckoutConfig: vi.fn().mockResolvedValue({ stripeEnabled: true, paypalEnabled: false }),
  getMyListings: vi.fn(),
  submitBooking: vi.fn().mockResolvedValue({
    bookingId: 812,
    accessToken: "preview-token",
    paymentRequired: true,
    amountCents: 80000,
    platformFeePercent: 10,
    platformFeeAmountCents: 8000,
    ownerPayoutAmountCents: 72000,
  }),
  createBookingCheckout: vi.fn(),
  confirmBookingPayment: vi.fn(),
  createBookingPaypalOrder: vi.fn(),
  captureBookingPaypalOrder: vi.fn(),
}));

function fillFreeAppointment() {
  fireEvent.change(screen.getByLabelText(/your name/i), { target: { value: "Sample Client" } });
  fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "sample@example.com" } });
  fireEvent.change(screen.getByLabelText(/^phone/i), { target: { value: "+17675550100" } });
  fireEvent.change(screen.getByLabelText(/preferred date/i), { target: { value: "2030-06-12" } });
  fireEvent.change(screen.getByLabelText(/preferred time/i), { target: { value: "14:00" } });
  fireEvent.change(screen.getByLabelText(/notes & preferences/i), { target: { value: "One consultation" } });
}

describe("BookingForm", () => {
  beforeEach(() => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: false, email: null });
    vi.mocked(getMyListings).mockReset().mockResolvedValue([]);
    vi.mocked(getBookingNotificationConfig).mockReset().mockResolvedValue(null);
    vi.mocked(getCustomerReminderDefaults).mockReset().mockResolvedValue(null);
    vi.mocked(getCheckoutConfig).mockClear();
    vi.mocked(submitBooking).mockClear();
  });

  it("shows the listing time zone and highlights every missing field", () => {
    render(
      <BookingForm
        slug="consultation"
        businessName="Island Consulting"
        timezone="America/Dominica"
      />,
    );

    expect(screen.getByLabelText("Booking time zone")).toHaveDisplayValue(/America\/Dominica/i);
    expect(screen.getByLabelText("Booking time zone")).toHaveAccessibleDescription(/dates and times use America\/Dominica/i);
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));

    expect(screen.getByText(/review the highlighted fields/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/your name/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/^email/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/^phone/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/preferred date/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/preferred time/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/notes & preferences/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/your name/i)).toHaveFocus();
    expect(submitBooking).not.toHaveBeenCalled();
  });

  it("uses the public site time zone when the listing response omits one", async () => {
    vi.mocked(getBookingNotificationConfig).mockResolvedValue({
      siteTimezone: "America/Dominica",
      channels: [{ id: "email", label: "Email" }],
      intervals: [60],
      maxIntervals: 1,
      defaults: { enabled: false, channels: ["email"], intervals: [60], quietHours: null, timezone: "", events: [] },
    });

    render(<BookingForm slug="consultation" businessName="Island Consulting" />);

    expect(await screen.findByText(/dates and times use America\/Dominica/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Booking time zone")).toHaveDisplayValue(/America\/Dominica/i);
  });

  it("keeps the same appointment when switching zones after entering a date and time", () => {
    render(<BookingForm slug="consultation" businessName="Island Consulting" timezone="+00:00" />);
    expect(screen.getByLabelText("Booking time zone")).toHaveDisplayValue("UTC");
    expect(screen.getAllByRole("option", { name: "UTC", exact: true })).toHaveLength(1);
    fillFreeAppointment();
    const time = screen.getByLabelText(/preferred time/i);
    fireEvent.change(time, { target: { value: "02:00" } });
    fireEvent.blur(time);
    fireEvent.change(screen.getByLabelText("Booking time zone"), { target: { value: "America/Dominica" } });

    expect(screen.getByLabelText(/preferred date/i)).toHaveValue("2030-06-11");
    expect(time).toHaveValue("10:00 PM");
    expect(screen.getByText(/host time · 2030-06-12 at 02:00 · UTC/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Booking time zone"), { target: { value: "" } });
    expect(screen.getByLabelText(/preferred date/i)).toHaveValue("2030-06-12");
    expect(time).toHaveValue("02:00 AM");
  });

  it("uses the host's next-day rate when the customer's appointment crosses midnight", async () => {
    vi.mocked(submitBooking).mockResolvedValueOnce({
      bookingId: 123, paymentRequired: true, amountCents: 12000, accessToken: "preview-token",
    });
    render(
      <BookingForm
        slug="consultation"
        businessName="Island Consulting"
        timezone="America/New_York"
        priceCents={7500}
        rateRules={[{ id: "next-day", startDate: "2030-06-13", endDate: "2030-06-13", priceCents: 12000 }]}
      />,
    );
    fireEvent.change(screen.getByLabelText("Booking time zone"), { target: { value: "America/Los_Angeles" } });
    expect(screen.getByRole("button", { name: "Next month" })).toBeInTheDocument();
    expect(screen.queryByText("Special rate")).not.toBeInTheDocument();
    fillFreeAppointment();
    fireEvent.change(screen.getByLabelText(/preferred time/i), { target: { value: "22:00" } });

    expect(screen.getByText(/host time · 2030-06-13 at 01:00/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /paid booking terms/i }));
    fireEvent.click(screen.getByRole("button", { name: /continue to payment · \$120\.00/i }));

    expect(await screen.findByRole("button", { name: /pay \$120\.00 USD with card/i })).toBeInTheDocument();
    expect(submitBooking).toHaveBeenCalledWith("consultation", expect.objectContaining({
      preferredDate: "2030-06-13",
      preferredTime: "01:00",
      quotedAmountCents: 12000,
    }));
  });

  it("asks for another time when the host's local clock repeats that minute", () => {
    render(<BookingForm slug="consultation" businessName="Island Consulting" timezone="America/New_York" />);
    fireEvent.change(screen.getByLabelText("Booking time zone"), { target: { value: "UTC" } });
    fillFreeAppointment();
    fireEvent.change(screen.getByLabelText(/preferred date/i), { target: { value: "2030-11-03" } });
    fireEvent.change(screen.getByLabelText(/preferred time/i), { target: { value: "05:30" } });
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));

    expect(screen.getByText(/falls during a clock change for the host/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/preferred time/i)).toHaveFocus();
    expect(submitBooking).not.toHaveBeenCalled();
  });

  it("rejects and highlights an appointment that is already past in the listing time zone", () => {
    render(
      <BookingForm
        slug="consultation"
        businessName="Island Consulting"
        timezone="America/Dominica"
      />,
    );
    fillFreeAppointment();
    fireEvent.change(screen.getByLabelText(/preferred date/i), { target: { value: "2000-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));

    expect(screen.getByLabelText(/preferred date/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/preferred time/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByText(/choose a future date and time in America\/Dominica/i).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/preferred date/i)).toHaveFocus();
    expect(submitBooking).not.toHaveBeenCalled();
  });

  it("handles a guest reminder opt-in without enabling account-only channels", async () => {
    vi.mocked(getBookingNotificationConfig).mockResolvedValue({
      channels: [{ id: "email", label: "Email" }, { id: "in_app", label: "Connect767 in-app", requiresAccount: true }],
      intervals: [30, 60, 1440],
      maxIntervals: 3,
      defaults: { enabled: false, channels: ["email"], intervals: [60], quietHours: null, timezone: "", events: [] },
    });
    vi.mocked(submitBooking).mockResolvedValueOnce({ bookingId: 123, paymentRequired: false });
    render(<BookingForm slug="consultation" businessName="Island Consulting" />);
    fillFreeAppointment();
    const summary = await screen.findByText("Booking Notifications & Reminders");
    summary.parentElement.open = true;
    fireEvent.click(screen.getByRole("checkbox", { name: "Send optional reminders" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "30 minutes" }));
    expect(screen.queryByRole("checkbox", { name: "Connect767 in-app" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));
    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(getCustomerReminderDefaults).not.toHaveBeenCalled();
    expect(submitBooking).toHaveBeenLastCalledWith("consultation", expect.objectContaining({
      notificationPreferences: expect.objectContaining({ enabled: true, channels: ["email"], intervals: [60, 30] }),
    }));
    expect(screen.getByText(/use the secure link in your booking email/i)).toBeInTheDocument();
  });

  it("shows the server-provided price and appointment duration", () => {
    render(
      <BookingForm
        slug="consultation"
        businessName="Island Consulting"
        priceCents={7500}
        durationMinutes={60}
      />,
    );

    expect(screen.getByText("$75.00 USD")).toBeInTheDocument();
    expect(screen.getByText(/choose a meeting length from 1 hour to 2 hours/i)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /paid booking terms/i })).toBeRequired();
    expect(screen.getByRole("button", { name: /continue to payment · \$75.00/i })).toBeDisabled();
  });

  it("keeps zero-price appointments in owner-confirmed request mode", () => {
    render(
      <BookingForm
        slug="free-consultation"
        businessName="Island Consulting"
        priceCents={0}
        durationMinutes={30}
      />,
    );

    expect(screen.getByText("Free")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /send booking request/i })).toBeInTheDocument();
  });

  it.each([
    ["appointment", "Book an appointment"],
    ["consultation", "Book a consultation"],
  ])("sends a free %s to the host without payment or paid terms", async (bookingType, heading) => {
    render(
      <BookingForm
        slug="free-consultation"
        businessName="Island Consulting"
        bookingType={bookingType}
        priceUnit="free"
        priceCents={7500}
        rateRules={[{ id: "old-rate", startDate: "2030-06-12", endDate: "2030-06-12", priceCents: 9000 }]}
      />,
    );

    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByText("Free")).toBeInTheDocument();
    fillFreeAppointment();
    expect(screen.queryByRole("checkbox", { name: /paid booking terms/i })).not.toBeInTheDocument();
    vi.mocked(submitBooking).mockResolvedValueOnce({ bookingId: 123, paymentRequired: false });
    fireEvent.click(screen.getByRole("button", { name: "Send booking request" }));

    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(getCheckoutConfig).not.toHaveBeenCalled();
    expect(submitBooking).toHaveBeenCalledWith("free-consultation", expect.objectContaining({
      bookingType,
      termsAccepted: false,
      quotedAmountCents: 0,
    }));
  });

  it("requires and highlights a profile choice when the client has multiple eligible listings", async () => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "sample@example.com" });
    vi.mocked(getMyListings).mockResolvedValueOnce([
      { id: 42, slug: "sample-studio", title: "Sample Studio", status: "publish" },
      { id: 43, slug: "sample-portfolio", title: "Sample Portfolio", status: "publish" },
      { id: 44, slug: "draft-studio", title: "Draft Studio", status: "draft" },
      { id: 45, slug: "pending-studio", title: "Pending Studio", status: "pending" },
      { id: 46, slug: "consultation", title: "The host listing", status: "publish" },
      { id: 47, slug: "protected-studio", title: "Protected Studio", status: "publish", bookingProfileShareable: false },
    ]);
    vi.mocked(submitBooking).mockResolvedValueOnce({ bookingId: 123, paymentRequired: false, customerProfileShared: true });
    render(<BookingForm slug="consultation" businessName="Island Consulting" />);

    const picker = await screen.findByLabelText(/share your listing profile/i);
    expect(picker).toHaveValue("");
    expect(picker).toBeRequired();
    expect(picker).toHaveClass("border-accent-400!");
    expect(picker).toHaveAccessibleDescription(/link to your public profile/i);
    expect(Array.from(picker.options, (option) => option.text)).toEqual([
      "Select a profile", "Sample Studio", "Sample Portfolio",
    ]);
    fillFreeAppointment();
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));
    expect(picker).toHaveAttribute("aria-invalid", "true");
    expect(picker).toHaveFocus();
    expect(screen.getByText("Choose a public listing profile to share.")).toBeInTheDocument();
    expect(submitBooking).not.toHaveBeenCalled();

    fireEvent.change(picker, { target: { value: "43" } });
    expect(picker).not.toHaveAttribute("aria-invalid");
    expect(picker).not.toHaveClass("border-accent-400!");
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));

    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(screen.getByText("Your public listing profile was attached to this booking.")).toBeInTheDocument();
    expect(submitBooking).toHaveBeenLastCalledWith(
      "consultation",
      expect.objectContaining({ clientListingId: 43 }),
    );
  });

  it("shows and automatically submits the customer's only eligible public listing", async () => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "sample@example.com" });
    vi.mocked(getMyListings).mockResolvedValueOnce([
      { id: 42, slug: "sample-studio", title: "Sample Studio", status: "publish", bookingProfileShareable: true },
      { id: 43, slug: "protected-studio", title: "Protected Studio", status: "publish", bookingProfileShareable: false },
    ]);
    vi.mocked(submitBooking).mockResolvedValueOnce({ bookingId: 123, paymentRequired: false, customerProfileShared: true });
    render(<BookingForm slug="consultation" businessName="Island Consulting" />);

    expect(await screen.findByText("Sample Studio")).toBeInTheDocument();
    expect(screen.getByText(/will be shared with the host/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/share your listing profile/i)).not.toBeInTheDocument();
    fillFreeAppointment();
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));

    expect(await screen.findByText("Your public listing profile was attached to this booking.")).toBeInTheDocument();
    expect(submitBooking).toHaveBeenCalledWith("consultation", expect.objectContaining({ clientListingId: 42 }));
  });

  it("drops the selected profile if the visitor signs out before submitting", async () => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "sample@example.com" });
    vi.mocked(getMyListings).mockResolvedValueOnce([
      { id: 42, slug: "sample-studio", title: "Sample Studio", status: "publish" },
      { id: 43, slug: "sample-portfolio", title: "Sample Portfolio", status: "publish" },
    ]);
    vi.mocked(submitBooking).mockResolvedValueOnce({ bookingId: 123, paymentRequired: false });
    const form = <BookingForm slug="consultation" businessName="Island Consulting" />;
    const { rerender } = render(form);

    const picker = await screen.findByLabelText(/share your listing profile/i);
    fireEvent.change(picker, { target: { value: "42" } });
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: false, email: null });
    rerender(<BookingForm slug="consultation" businessName="Island Consulting" />);
    expect(screen.queryByLabelText(/share your listing profile/i)).not.toBeInTheDocument();
    fillFreeAppointment();
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));

    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(vi.mocked(submitBooking).mock.lastCall[1]).not.toHaveProperty("clientListingId");
  });

  it("retries a failed profile lookup before allowing the signed-in client to book", async () => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true, email: "sample@example.com" });
    vi.mocked(getMyListings).mockRejectedValueOnce(new Error("Listing lookup failed")).mockResolvedValueOnce([]);
    render(<BookingForm slug="consultation" businessName="Island Consulting" />);

    expect(await screen.findByText(/your listings couldn’t be loaded/i)).toBeVisible();
    const submit = screen.getByRole("button", { name: /send booking request/i });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/there aren’t any other published listings/i)).toBeInTheDocument();
    expect(submit).toBeEnabled();
  });

  it("marks every appointment field as required", () => {
    render(
      <BookingForm
        slug="consultation"
        businessName="Island Consulting"
        priceCents={0}
        durationMinutes={30}
      />,
    );

    expect(screen.getByLabelText(/your name/i)).toBeRequired();
    expect(screen.getByLabelText(/email/i)).toBeRequired();
    expect(screen.getByLabelText(/phone/i)).toBeRequired();
    expect(screen.getByLabelText(/preferred date/i)).toBeRequired();
    expect(screen.getByLabelText(/preferred time/i)).toBeRequired();
    expect(screen.getByLabelText(/meeting length/i)).toBeRequired();
    expect(screen.getByLabelText(/notes & preferences/i)).toBeRequired();
  });

  it.each([
    ["AM", "00:03"],
    ["PM", "12:03"],
  ])("submits an exact time at 12:03 %s", async (period, preferredTime) => {
    vi.mocked(submitBooking).mockResolvedValueOnce({ bookingId: 123, paymentRequired: false });
    render(<BookingForm slug="consultation" businessName="Island Consulting" />);
    fillFreeAppointment();

    fireEvent.click(screen.getByRole("button", { name: "Open clock picker" }));
    fireEvent.change(screen.getByLabelText("Hour"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Minute"), { target: { value: "03" } });
    fireEvent.click(screen.getByRole("button", { name: period }));
    fireEvent.click(screen.getByRole("button", { name: "Set time" }));

    expect(screen.getByLabelText(/preferred time/i)).toHaveValue(`12:03 ${period}`);
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));
    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(submitBooking).toHaveBeenLastCalledWith("consultation", expect.objectContaining({ preferredTime }));
  });

  it("allows manual time entry without a browser picker", async () => {
    vi.mocked(submitBooking).mockResolvedValueOnce({ bookingId: 123, paymentRequired: false });
    render(<BookingForm slug="consultation" businessName="Island Consulting" />);
    fillFreeAppointment();
    const time = screen.getByLabelText(/preferred time/i);
    expect(time).toHaveAttribute("type", "text");
    fireEvent.change(time, { target: { value: "9:65 AM" } });
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));
    expect(time).toHaveAttribute("aria-invalid", "true");
    expect(submitBooking).not.toHaveBeenCalled();

    fireEvent.change(time, { target: { value: "9:05 pm" } });
    fireEvent.blur(time);
    expect(time).toHaveValue("09:05 PM");
    fireEvent.click(screen.getByRole("button", { name: /send booking request/i }));
    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(submitBooking).toHaveBeenCalledWith("consultation", expect.objectContaining({ preferredTime: "21:05" }));
  });

  it("discards changes when cancelling or pressing Escape and returns focus to the clock", () => {
    render(<BookingForm slug="consultation" businessName="Island Consulting" />);
    const time = screen.getByLabelText(/preferred time/i);
    const toggle = screen.getByRole("button", { name: "Open clock picker" });
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("Minute"), { target: { value: "59" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(time).toHaveValue("");
    expect(toggle).toHaveFocus();

    fireEvent.change(time, { target: { value: "14:03" } });
    fireEvent.click(toggle);
    expect(screen.getByLabelText("Hour")).toHaveFocus();
    expect(screen.getByLabelText("Hour")).toHaveValue("2");
    expect(screen.getByRole("button", { name: "PM" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(screen.getByLabelText("Hour"), { key: "Escape" });
    expect(time).toHaveValue("14:03");
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("calculates a rental total from check-in and check-out dates", () => {
    render(
      <BookingForm
        slug="island-villa"
        businessName="Island Villa"
        bookingType="rental"
        priceCents={12500}
      />,
    );

    expect(screen.getByText("$125.00 USD / night")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/check-in/i), { target: { value: "2030-06-10" } });
    fireEvent.change(screen.getByLabelText(/check-out/i), { target: { value: "2030-06-13" } });

    expect(screen.getByText(/3 nights · rates shown on calendar/i)).toBeInTheDocument();
    expect(screen.getByText(/total \$375.00/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /paid booking terms/i }));
    expect(screen.getByRole("button", { name: /continue to payment · \$375.00/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/preferred time/i)).not.toBeInTheDocument();
  });

  it("uses a daily rate for equipment rentals", () => {
    render(
      <BookingForm
        slug="island-tools"
        businessName="Island Tools"
        bookingType="tools"
        priceCents={4000}
      />,
    );

    expect(screen.getByText("$40.00 USD / day")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/start date/i), { target: { value: "2030-06-10" } });
    fireEvent.change(screen.getByLabelText(/end date/i), { target: { value: "2030-06-13" } });
    expect(screen.getByText(/3 days · rates shown on calendar/i)).toBeInTheDocument();
    expect(screen.getByText(/total \$120.00/i)).toBeInTheDocument();
  });

  it("uses a monthly rate for long-term housing", () => {
    render(
      <BookingForm
        slug="long-term-home"
        businessName="Long Term Home"
        bookingType="long-term-rental-housing"
        priceCents={120000}
      />,
    );

    expect(screen.getByText("$1200.00 USD / month")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/start date/i), { target: { value: "2030-01-01" } });
    fireEvent.change(screen.getByLabelText(/end date/i), { target: { value: "2030-03-02" } });
    expect(screen.getByText(/2 months · rates shown on calendar/i)).toBeInTheDocument();
    expect(screen.getByText(/total \$2400.00/i)).toBeInTheDocument();
  });

  it("uses the saved weekly rate period in the calendar and total", () => {
    render(
      <BookingForm
        slug="weekly-villa"
        businessName="Weekly Villa"
        bookingType="apartments"
        rentalRateUnit="week"
        priceCents={95000}
      />,
    );

    expect(screen.getByText("$950.00 USD / week")).toBeInTheDocument();
    expect(screen.getByText(/prices shown in USD per week/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/start date/i), { target: { value: "2030-06-01" } });
    fireEvent.change(screen.getByLabelText(/end date/i), { target: { value: "2030-06-15" } });
    expect(screen.getByText(/2 weeks · rates shown on calendar/i)).toBeInTheDocument();
    expect(screen.getByText(/total \$1900.00/i)).toBeInTheDocument();
  });

  it("requires acceptance of the paid booking terms", () => {
    render(
      <BookingForm
        slug="consultation"
        businessName="Island Consulting"
        priceCents={7500}
        durationMinutes={60}
      />,
    );

    const checkbox = screen.getByRole("checkbox", { name: /paid booking terms/i });
    const continueButton = screen.getByRole("button", { name: /continue to payment/i });

    expect(checkbox).not.toBeChecked();
    expect(continueButton).toBeDisabled();
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(continueButton).toBeEnabled();
  });

  it("labels the base rate and uses the lower seasonal rate in the customer total", () => {
    render(
      <BookingForm
        slug="island-villa"
        businessName="Island Villa"
        bookingType="rental"
        priceCents={20000}
        rateRules={[{
          id: "winter",
          label: "Winter season",
          period: "season",
          startDate: "2030-12-01",
          endDate: "2030-12-31",
          priceCents: 15000,
        }]}
      />,
    );

    expect(screen.getByText("Base rate $200.00 USD / night")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/check-in/i), { target: { value: "2030-12-10" } });
    fireEvent.change(screen.getByLabelText(/check-out/i), { target: { value: "2030-12-13" } });
    expect(screen.getByText(/total \$450\.00/i)).toBeInTheDocument();
  });

  it("shows a complete nightly date range and charges a weekly special once", () => {
    render(
      <BookingForm
        slug="james-local-fruits"
        businessName="James Local Fruits"
        bookingType="rental"
        priceCents={20000}
        rateRules={[{
          id: "new-year-week",
          label: "New Year week",
          period: "week",
          startDate: "2030-01-01",
          endDate: "2030-01-07",
          priceCents: 80000,
        }]}
      />,
    );

    fireEvent.change(screen.getByLabelText(/check-in/i), { target: { value: "2030-01-01" } });

    expect(screen.getByLabelText(/check-out/i)).toHaveValue("2030-01-08");
    expect(screen.getByText(/7 nights · rates shown on calendar/i)).toHaveTextContent("Jan 1–8, 2030");
    expect(screen.getByText(/total \$800\.00/i)).toBeInTheDocument();
  });

  it("replaces the base nightly rate with the exact server total at payment", async () => {
    render(
      <BookingForm
        slug="james-local-fruits"
        businessName="James Local Fruits"
        bookingType="rental"
        priceCents={20000}
        rateRules={[{
          id: "new-year-week",
          label: "New Year week",
          period: "week",
          startDate: "2030-01-01",
          endDate: "2030-01-07",
          priceCents: 80000,
        }]}
      />,
    );

    fireEvent.change(screen.getByLabelText(/your name/i), { target: { value: "Dale Prosper" } });
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "dale@example.com" } });
    fireEvent.change(screen.getByLabelText(/^phone/i), { target: { value: "+17675550100" } });
    fireEvent.change(screen.getByLabelText(/check-in/i), { target: { value: "2030-01-01" } });
    expect(screen.getByLabelText(/check-out/i)).toHaveValue("2030-01-08");
    fireEvent.change(screen.getByLabelText(/notes & preferences/i), { target: { value: "Weekly stay" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /paid booking terms/i }));
    fireEvent.click(screen.getByRole("button", { name: /continue to payment · \$800\.00/i }));

    expect(await screen.findByRole("heading", { name: "James Local Fruits" })).toBeInTheDocument();
    expect(submitBooking).toHaveBeenLastCalledWith(
      "james-local-fruits",
      expect.objectContaining({ quotedAmountCents: 80000 }),
    );
    expect(screen.getByText(/jan 1–8, 2030 · 7 nights/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /pay \$800\.00 USD with card/i })).toBeInTheDocument();
    expect(screen.queryByText(/Connect767 fee/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Owner payout/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/from \$200\.00 \/ night/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/total due/i)).not.toBeInTheDocument();
  });

  it("blocks checkout when the server total does not match the calendar quote", async () => {
    vi.mocked(submitBooking).mockResolvedValueOnce({
      bookingId: 813,
      accessToken: "stale-plugin-token",
      paymentRequired: true,
      amountCents: 560000,
    });

    render(
      <BookingForm
        slug="james-local-fruits"
        businessName="James Local Fruits"
        bookingType="rental"
        priceCents={20000}
        rateRules={[{
          id: "new-year-week",
          label: "New Year week",
          period: "week",
          startDate: "2030-01-01",
          endDate: "2030-01-07",
          priceCents: 80000,
        }]}
      />,
    );

    fireEvent.change(screen.getByLabelText(/your name/i), { target: { value: "Dale Prosper" } });
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "dale@example.com" } });
    fireEvent.change(screen.getByLabelText(/^phone/i), { target: { value: "+17675550100" } });
    fireEvent.change(screen.getByLabelText(/check-in/i), { target: { value: "2030-01-01" } });
    fireEvent.change(screen.getByLabelText(/notes & preferences/i), { target: { value: "Weekly stay" } });

    const terms = screen.getByRole("checkbox", { name: /paid booking terms/i });
    expect(terms).toBeRequired();
    expect(terms).toHaveAttribute("aria-required", "true");
    expect(screen.getByText(/required before continuing/i)).toBeInTheDocument();
    fireEvent.click(terms);
    fireEvent.click(screen.getByRole("button", { name: /continue to payment · \$800\.00/i }));

    expect(await screen.findByText(/payment was stopped/i)).toHaveTextContent("$5600.00");
    expect(screen.getByText(/payment was stopped/i)).toHaveTextContent("$800.00");
    expect(screen.queryByRole("button", { name: /pay \$5600\.00/i })).not.toBeInTheDocument();
  });

  it("updates an hourly meeting price when the visitor changes duration", () => {
    render(
      <BookingForm
        slug="strategy-session"
        businessName="Island Consulting"
        priceCents={12000}
        priceUnit="hour"
        durationMinutes={30}
        maxDurationMinutes={120}
      />,
    );
    expect(screen.getByText("$120.00 USD / hour")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/preferred date/i), { target: { value: "2030-07-03" } });
    fireEvent.change(screen.getByLabelText(/meeting length/i), { target: { value: "90" } });
    expect(screen.getAllByText(/1 hr 30 min/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /continue to payment · \$180.00/i })).toBeInTheDocument();
  });
});
