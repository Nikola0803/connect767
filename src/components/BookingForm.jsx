import { useEffect, useMemo, useState } from "react";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import {
  captureBookingPaypalOrder,
  confirmBookingPayment,
  createBookingCheckout,
  createBookingPaypalOrder,
  getCheckoutConfig,
  getMyListings,
  submitBooking,
} from "../data/repository";
import { bookingNotificationConfigForAccount, getBookingNotificationConfig, getCustomerReminderDefaults } from "../data/customerBookings";
import { useAuth } from "../hooks/useAuth";
import { formatBookingSchedule } from "../lib/bookingCalendar";
import { bookingTimeZoneLabel, resolveBookingMinute, zonedMinute } from "../lib/bookingTimeZone";
import { isLiveApi } from "../lib/config";
import { getStripe } from "../lib/stripeClient";
import {
  bookingRateUnit,
  bookingTypeLabel,
  isFreeMeetingPricing,
  isRentalBookingType,
  meetingDurationOptions,
  normalizeRentalRateUnit,
  rentalUnitsBetween,
} from "../lib/bookingTypes";
import { bookingPriceForSelection, checkoutAfterFlatRateSelection, checkoutForFlatRateStart, normalizeBookingRateRules } from "../lib/bookingRates";
import PaypalButton from "./PaypalButton";
import BookingPriceCalendar from "./booking/BookingPriceCalendar";
import BookingCalendarActions from "./booking/BookingCalendarActions";
import BookingReminderPreferences from "./booking/BookingReminderPreferences";
import BookingTimePicker from "./booking/BookingTimePicker";
import BookingTimezoneSelect from "./booking/BookingTimezoneSelect";
import Button from "./ui/Button";
import { FormField, Input, Select, Textarea } from "./ui/FormField";
import { formatUsdCents, getCurrencyDisclosure } from "../lib/currency";

const formatPrice = (cents) => formatUsdCents(cents);
const pluralize = (unit, count) => `${unit}${count === 1 ? "" : "s"}`;
const formatDuration = (minutes) => {
  const value = Number(minutes) || 0;
  if (value < 60) return `${value} minutes`;
  const hours = Math.floor(value / 60);
  const remainder = value % 60;
  return remainder ? `${hours} hr ${remainder} min` : `${hours} ${hours === 1 ? "hour" : "hours"}`;
};
const formatStayRange = (start, end) => {
  if (!start || !end) return "";
  const startDate = new Date(`${start}T12:00:00`);
  const endDate = new Date(`${end}T12:00:00`);
  const sameYear = startDate.getFullYear() === endDate.getFullYear();
  const sameMonth = sameYear && startDate.getMonth() === endDate.getMonth();
  const startLabel = startDate.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  const endLabel = sameMonth
    ? `${endDate.getDate()}, ${endDate.getFullYear()}`
    : endDate.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
  return `${startLabel}–${endLabel}`;
};

function BookingCardPayment({ booking, amountCents, onSuccess }) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const pay = async (event) => {
    event.preventDefault();
    if (!stripe || !elements) return;
    setSubmitting(true);
    setError(null);
    const { error: stripeError } = await stripe.confirmPayment({ elements, redirect: "if_required" });
    if (stripeError) {
      setError(stripeError.message || "Payment failed. Please try again.");
      setSubmitting(false);
      return;
    }
    try {
      const result = await confirmBookingPayment(booking.bookingId, booking.accessToken);
      if (result.status === "paid") onSuccess(result);
      else setError("Payment is still processing. You'll receive confirmation by email.");
    } catch {
      setError("Payment went through, but confirmation is still processing. Check your email.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={pay} className="mt-4">
      <PaymentElement />
      {error && <p className="text-xs text-accent-600 font-label mt-3">{error}</p>}
      <Button type="submit" variant="primary" className="w-full mt-4" disabled={!stripe || submitting}>
        {submitting ? "Processing…" : `Pay ${formatPrice(amountCents)} & confirm booking`}
      </Button>
    </form>
  );
}

export default function BookingForm({
  slug,
  businessName,
  bookingType = "appointment",
  priceCents = 0,
  rentalRateUnit = "",
  rateRules = [],
  durationMinutes = 30,
  priceUnit = "appointment",
  maxDurationMinutes = 120,
  timezone = "",
}) {
  const durationOptions = meetingDurationOptions(durationMinutes, maxDurationMinutes);
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    preferredDate: "",
    preferredTime: "",
    checkIn: "",
    checkOut: "",
    notes: "",
    durationMinutes: String(durationOptions[0]),
  });
  const selectedDuration = durationOptions.includes(Number(form.durationMinutes))
    ? Number(form.durationMinutes)
    : durationOptions[0];
  const [step, setStep] = useState("details");
  const [booking, setBooking] = useState(null);
  const [paymentConfig, setPaymentConfig] = useState(null);
  const [clientSecret, setClientSecret] = useState("");
  const [bookingConfirmation, setBookingConfirmation] = useState(null);
  const [notificationConfig, setNotificationConfig] = useState(null);
  const [selectedTimezone, setSelectedTimezone] = useState("");
  const [reminderDefaults, setReminderDefaults] = useState(null);
  const [reminderDraft, setReminderDraft] = useState(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});

  const { isAuthenticated, email: signedInEmail } = useAuth();
  const profileAccount = isAuthenticated ? signedInEmail : null;
  const savedForAccount = Boolean(profileAccount && form.email.trim().toLowerCase() === profileAccount.toLowerCase());
  const availableNotificationConfig = bookingNotificationConfigForAccount(notificationConfig, savedForAccount);
  const accountPreferences = savedForAccount && reminderDefaults?.account === profileAccount ? reminderDefaults.preferences : null;
  const selectedPreferences = reminderDraft?.slug === slug && reminderDraft?.account === profileAccount && reminderDraft?.savedForAccount === savedForAccount
    ? reminderDraft.preferences
    : null;
  const reminderPreferences = selectedPreferences || accountPreferences || availableNotificationConfig?.defaults;
  const configuredTimezone = timezone || notificationConfig?.siteTimezone;
  const hostTimezone = !configuredTimezone || /^[+-]00:00$/.test(configuredTimezone) ? "UTC" : configuredTimezone;
  const appointmentTimezone = selectedTimezone || hostTimezone;
  useEffect(() => {
    let active = true;
    getBookingNotificationConfig().then((config) => {
      if (active) setNotificationConfig(config);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!profileAccount || !notificationConfig?.channels?.length) return;
    let active = true;
    getCustomerReminderDefaults().then((result) => {
      if (active && result?.preferences) setReminderDefaults({ account: profileAccount, preferences: result.preferences });
    }).catch(() => {});
    return () => { active = false; };
  }, [profileAccount, notificationConfig]);
  const [accountListings, setAccountListings] = useState(null);
  const [profileSelection, setProfileSelection] = useState(null);
  const [profileLookupAttempt, setProfileLookupAttempt] = useState(0);
  useEffect(() => {
    setAccountListings(null);
    setProfileSelection(null);
    if (!profileAccount) return;

    let active = true;
    getMyListings()
      .then((listings) => {
        if (active) {
          setAccountListings({
            account: profileAccount,
            listings: Array.isArray(listings) ? listings : [],
            unavailable: !Array.isArray(listings),
          });
        }
      })
      .catch(() => {
        if (active) setAccountListings({ account: profileAccount, listings: [], unavailable: true });
      });
    return () => { active = false; };
  }, [profileAccount, profileLookupAttempt]);
  useEffect(() => setProfileSelection(null), [slug]);

  const profileLookup = profileAccount && accountListings?.account === profileAccount ? accountListings : null;
  const clientListings = profileLookup
    ? profileLookup.listings.filter((listing) =>
        listing.status === "publish" && listing.slug && listing.slug !== slug && listing.bookingProfileShareable !== false,
      )
    : [];
  const needsProfileChoice = clientListings.length > 1;
  const profileLookupBlocked = Boolean(profileAccount && (!profileLookup || profileLookup.unavailable));
  const selectedProfile = profileSelection && profileSelection.hostSlug === slug && profileSelection.account === profileAccount
    ? clientListings.find((listing) => String(listing.id) === profileSelection.id)
    : null;
  const clientListing = clientListings.length === 1 ? clientListings[0] : selectedProfile;

  const setFieldValue = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };
  const clearFieldErrors = (...fields) => setFieldErrors((current) => {
    if (!fields.some((field) => current[field])) return current;
    const next = { ...current };
    fields.forEach((field) => delete next[field]);
    return next;
  });
  const update = (field) => (event) => setFieldValue(field, event.target.value);
  const isRental = isRentalBookingType(bookingType);
  const meetingName = bookingType === "consultation" ? "consultation" : "appointment";
  const bookingHeading = isRental
    ? `Book ${bookingTypeLabel(bookingType).toLowerCase()}`
    : meetingName === "consultation" ? "Book a consultation" : "Book an appointment";
  const freeMeeting = isFreeMeetingPricing(bookingType, priceUnit);
  const usesOtherTimezone = appointmentTimezone !== hostTimezone;
  const appointment = useMemo(() => {
    if (isRental || !form.preferredDate || !form.preferredTime) return null;
    const selection = resolveBookingMinute(form.preferredDate, form.preferredTime, appointmentTimezone);
    if (selection.status !== "valid") return selection;

    const [date, time] = zonedMinute(hostTimezone, selection.instant).split("T");
    // The booking endpoint accepts host-local dates and times. During a
    // fall-back overlap it cannot tell the two occurrences apart.
    if (usesOtherTimezone) {
      const hostTime = resolveBookingMinute(date, time, hostTimezone);
      if (hostTime.status !== "valid" || hostTime.instant.getTime() !== selection.instant.getTime()) {
        return { status: "host-unavailable" };
      }
    }
    return { ...selection, date, time };
  }, [isRental, form.preferredDate, form.preferredTime, appointmentTimezone, hostTimezone, usesOtherTimezone]);

  const changeAppointmentTimezone = (nextTimezone) => {
    setSelectedTimezone(nextTimezone);
    clearFieldErrors("preferredDate", "preferredTime");
    if (!form.preferredDate || !form.preferredTime) return;
    if (appointment?.status !== "valid") {
      setFieldValue("preferredTime", "");
      return;
    }
    const [preferredDate, preferredTime] = zonedMinute(nextTimezone || hostTimezone, appointment.instant).split("T");
    setForm((current) => ({ ...current, preferredDate, preferredTime }));
  };

  const rateUnit = isRentalBookingType(bookingType)
    ? normalizeRentalRateUnit(rentalRateUnit, bookingType)
    : bookingRateUnit(bookingType);
  const units = rentalUnitsBetween(form.checkIn, form.checkOut, rateUnit);
  const unitLabel = pluralize(rateUnit, units);
  const basePriceCents = freeMeeting ? 0 : priceCents;
  const normalizedRules = freeMeeting ? [] : normalizeBookingRateRules(rateRules);
  const pricingDate = appointment?.status === "valid" ? appointment.date : usesOtherTimezone ? "" : form.preferredDate;
  const totalCents = bookingPriceForSelection({
    bookingType,
    basePriceCents,
    rules: normalizedRules,
    preferredDate: pricingDate,
    checkIn: form.checkIn,
    checkOut: form.checkOut,
    rateUnit,
    durationMinutes: selectedDuration,
    priceUnit,
  });
  const hasPaidRates = Number(basePriceCents) > 0 || normalizedRules.some((rule) => rule.priceCents > 0);
  const variablePricing = normalizedRules.length > 0;
  const ratePrefix = variablePricing ? (isRental ? "Base rate " : "From ") : "";
  const hasDateSelection = isRental ? units > 0 : Boolean(pricingDate);
  const isPaid = hasDateSelection ? totalCents > 0 : hasPaidRates;
  const paymentAmountCents = Math.max(0, Number(booking?.amountCents ?? totalCents) || 0);
  const showingPayment = step === "choosePayment" || step === "card";
  const bookingTimezone = isRental ? hostTimezone : appointmentTimezone;
  const bookingToday = zonedMinute(bookingTimezone).slice(0, 10) || new Date().toISOString().slice(0, 10);
  const commonValid = [form.name, form.email, form.phone, form.notes].every((value) => value.trim());
  const valid = commonValid && (!isPaid || termsAccepted) && (isRental
    ? Boolean(form.checkIn && form.checkOut && units > 0)
    : Boolean(form.preferredDate && form.preferredTime));

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (profileLookupBlocked) return;
    if (isPaid && !termsAccepted) {
      setError("You must accept the Paid Booking Terms before continuing to payment.");
      return;
    }
    const errors = {};
    if (needsProfileChoice && !clientListing) errors.clientListing = "Choose a public listing profile to share.";
    if (!form.name.trim()) errors.name = "Enter your name.";
    if (!form.email.trim()) errors.email = "Enter your email address.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errors.email = "Enter a valid email address.";
    if (!form.phone.trim()) errors.phone = "Enter your phone number.";
    if (!form.notes.trim()) errors.notes = "Tell the host what you need.";
    if (isRental) {
      if (!form.checkIn) errors.checkIn = `Choose a ${rateUnit === "night" ? "check-in" : "start"} date.`;
      else if (form.checkIn < bookingToday) errors.checkIn = `Choose today or later in ${bookingTimeZoneLabel(hostTimezone)}.`;
      if (!form.checkOut || units <= 0) errors.checkOut = `Choose an end date after the ${rateUnit === "night" ? "check-in" : "start"} date.`;
    } else {
      if (!form.preferredDate) errors.preferredDate = "Choose a preferred date.";
      if (!form.preferredTime) errors.preferredTime = "Choose a preferred time.";
      if (appointment?.status === "invalid") {
        errors.preferredTime = "That time is unavailable in the selected time zone. Choose another time.";
      } else if (appointment?.status === "ambiguous") {
        errors.preferredTime = "That time occurs twice in the selected time zone when clocks change. Choose another time.";
      } else if (appointment?.status === "host-unavailable") {
        errors.preferredTime = "That time falls during a clock change for the host. Choose another time.";
      } else if (appointment?.status === "valid" && appointment.instant.getTime() <= Date.now()) {
        const message = `Choose a future date and time in ${bookingTimeZoneLabel(appointmentTimezone, appointment.instant)}.`;
        errors.preferredDate = message;
        errors.preferredTime = message;
      }
    }
    if (!valid || Object.keys(errors).length) {
      setFieldErrors(errors);
      setError("Review the highlighted fields before sending your booking request.");
      const firstField = ["clientListing", "name", "email", "phone", "checkIn", "checkOut", "preferredDate", "preferredTime", "notes"]
        .find((field) => errors[field]);
      const ids = { clientListing: "booking-client-listing", name: "booking-name", email: "booking-email", phone: "booking-phone", checkIn: "booking-check-in", checkOut: "booking-check-out", preferredDate: "booking-date", preferredTime: "booking-time", notes: "booking-notes" };
      if (firstField) document.getElementById(ids[firstField])?.focus();
      return;
    }
    setFieldErrors({});
    setError(null);
    setSending(true);
    try {
      let config = null;
      if (isPaid) {
        config = await getCheckoutConfig();
        if (!config?.stripeEnabled && !config?.paypalEnabled) {
          throw new Error("Online payment is temporarily unavailable. Please contact the business.");
        }
      }
      const result = await submitBooking(slug, {
        ...form,
        ...(!isRental ? { preferredDate: appointment.date, preferredTime: appointment.time } : {}),
        ...(clientListing ? { clientListingId: Number(clientListing.id) } : {}),
        ...(selectedPreferences ? { notificationPreferences: selectedPreferences } : {}),
        durationMinutes: selectedDuration,
        bookingType,
        termsAccepted,
        quotedAmountCents: totalCents,
      });
      if (isPaid && Number(result?.amountCents) !== totalCents) {
        throw new Error(
          `Payment was stopped because the verified checkout total (${formatPrice(result?.amountCents)}) did not match the calendar total (${formatPrice(totalCents)}). Refresh the page and try again.`,
        );
      }
      setBooking(result);
      if (result.paymentRequired) {
        setPaymentConfig(config);
        setStep("choosePayment");
      } else {
        setStep("requested");
      }
    } catch (requestError) {
      if (requestError?.payload?.code === "c767_bad_appointment_date" || /valid future date and time/i.test(requestError?.message || "")) {
        const message = `Choose a future date and time in ${bookingTimeZoneLabel(appointmentTimezone)}.`;
        setFieldErrors((current) => ({ ...current, preferredDate: message, preferredTime: message }));
        document.getElementById("booking-date")?.focus();
      }
      setError(requestError.message || "Couldn't send your request. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const startCard = async () => {
    setError(null);
    setSending(true);
    try {
      const result = await createBookingCheckout(booking.bookingId, booking.accessToken);
      setClientSecret(result.clientSecret);
      setStep("card");
    } catch (checkoutError) {
      setError(checkoutError.message || "Couldn't start card payment.");
    } finally {
      setSending(false);
    }
  };

  const finish = (result) => {
    setBookingConfirmation(result);
    setStep(result.bookingStatus && result.bookingStatus !== "confirmed" ? "paid" : "confirmed");
  };

  if (["requested", "paid", "confirmed"].includes(step)) {
    const confirmed = step === "confirmed";
    const meetingUrl = bookingConfirmation?.meetingUrl;
    const meetingInstructions = bookingConfirmation?.meetingInstructions;
    const bookingId = booking?.bookingId || booking?.id;
    const managementUrl = savedForAccount && bookingId ? "/my-bookings?booking=" + encodeURIComponent(bookingId) : "/my-bookings";
    const calendarBooking = {
      id: bookingId,
      listingTitle: businessName,
      preferredDate: appointment?.date || form.preferredDate,
      preferredTime: appointment?.time || form.preferredTime,
      checkIn: form.checkIn,
      checkOut: form.checkOut,
      durationMinutes: selectedDuration,
      startUtc: bookingConfirmation?.startUtc || booking?.startUtc || appointment?.instant?.toISOString(),
      endUtc: bookingConfirmation?.endUtc || booking?.endUtc,
      timezone: isRental ? bookingConfirmation?.timezone : appointmentTimezone,
      allDay: bookingConfirmation?.allDay,
      location: bookingConfirmation?.location,
      meetingUrl,
      meetingInstructions,
    };
    const appointmentSummary = !isRental && usesOtherTimezone && calendarBooking.startUtc
      ? formatBookingSchedule(calendarBooking)
      : "";
    return (
      <div className="rounded-2xl border border-primary-200 bg-primary-50/60 p-6 text-center">
        <div className="w-12 h-12 mx-auto flex items-center justify-center rounded-full bg-primary-100 text-primary-700 mb-3">
          <i className={`${confirmed ? "ri-video-chat-fill" : "ri-check-line"} text-xl`} />
        </div>
        <h3 className="font-heading text-lg font-medium text-foreground-950 mb-1.5">
          {confirmed ? "Booking confirmed" : step === "paid" ? "Payment received" : "Request sent"}
        </h3>
        <p className="text-sm text-foreground-600 font-label">
          {confirmed
            ? isRental
              ? `Your ${units}-${rateUnit} ${bookingTypeLabel(bookingType).toLowerCase()} booking with ${businessName} is confirmed.`
              : `Your ${formatDuration(selectedDuration)} ${meetingName} with ${businessName} is confirmed.`
            : step === "paid"
              ? "Your payment was received. Check your booking status for confirmation."
              : isRental
              ? `${businessName} will review your rental dates and confirm with you directly.`
              : `${businessName} will review your preferred time and confirm with you directly.`}
        </p>
        {appointmentSummary && <p className="mt-2 text-sm font-semibold text-primary-900">{appointmentSummary}</p>}
        {booking?.customerProfileShared === true && (
          <p className="mt-3 text-xs font-semibold text-primary-800">Your public listing profile was attached to this booking.</p>
        )}
        {booking?.customerProfileShared === false && clientListing && (
          <p className="mt-3 text-xs text-foreground-700">The selected public profile could not be attached to this booking.</p>
        )}
        {confirmed && !isRental && meetingUrl && (
          <a
            href={meetingUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center gap-2 mt-4 px-5 py-2.5 rounded-md bg-primary-600 text-background-50 text-sm font-semibold hover:bg-primary-700"
          >
            <i className="ri-video-chat-line" />
            Join meeting
          </a>
        )}
        {confirmed && !isRental && meetingInstructions && (
          <div className="mx-auto mt-4 max-w-xl rounded-xl border border-primary-200 bg-background-50 p-4 text-left">
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-primary-800">Meeting instructions</p>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground-700 font-label">
              {meetingInstructions}
            </p>
          </div>
        )}
        {confirmed && !isRental && !meetingUrl && (
          <p className="text-xs text-foreground-500 font-label mt-3">
            The business will send the meeting details separately. A confirmation was emailed to you.
          </p>
        )}
        {confirmed && <BookingCalendarActions booking={calendarBooking} managementUrl={managementUrl} className="mx-auto mt-4 w-fit max-w-full" />}
        {notificationConfig && bookingId && (
          savedForAccount
            ? <Button href={managementUrl} variant="outline" className="mt-4">Manage booking</Button>
            : <p className="mt-4 text-sm text-foreground-600">Use the secure link in your booking email to manage your booking and reminders.</p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-background-200/70 bg-background-50 p-5 md:p-6">
      <div className="flex items-start justify-between gap-4 mb-1">
        <h3 className="font-heading text-lg font-medium text-foreground-950">{showingPayment ? businessName : bookingHeading}</h3>
        {!showingPayment && (
          <span className="text-sm font-semibold text-primary-800 whitespace-nowrap">
            {isPaid
              ? `${ratePrefix}${formatPrice(basePriceCents)}${isRental ? ` / ${rateUnit}` : priceUnit === "minute" ? " / minute" : priceUnit === "hour" ? " / hour" : ""}`
              : "Free"}
          </span>
        )}
      </div>
      <p className="text-xs text-foreground-600 font-label mb-5">
        {isRental ? (rateUnit === "night" ? "Select your check-in and check-out dates. " : "Select your start and end dates. ") : `Choose a meeting length from ${formatDuration(durationOptions[0])} to ${formatDuration(durationOptions[durationOptions.length - 1])}. `}{isPaid
          ? isRental ? `Your total is calculated by the number of ${rateUnit}s. Date-specific prices are shown on the calendar before payment.` : "Choose a preferred time. Any date-specific rate is shown before secure payment and confirmation."
          : isRental ? "Send a request and the owner will confirm availability." : "Choose a preferred time; the business will confirm it with you."}
      </p>
      {isPaid && <p className="-mt-3 mb-5 text-[11px] font-semibold text-primary-700">{getCurrencyDisclosure()}</p>}

      {step === "details" && (
        <form onSubmit={handleSubmit} noValidate>
          <div className="space-y-3">
            <div className={`rounded-lg border px-3.5 py-3 ${needsProfileChoice && !clientListing ? "border-accent-300 bg-accent-50/50" : "border-background-200"}`}>
              {needsProfileChoice ? (
                <>
                  <FormField label="Share your listing profile" htmlFor="booking-client-listing" required error={fieldErrors.clientListing}>
                    <Select
                      id="booking-client-listing"
                      className={!clientListing && !fieldErrors.clientListing ? "border-accent-400!" : ""}
                      aria-describedby="booking-client-listing-hint"
                      value={clientListing ? String(clientListing.id) : ""}
                      onChange={(event) => {
                        setProfileSelection({ id: event.target.value, account: profileAccount, hostSlug: slug });
                        clearFieldErrors("clientListing");
                      }}
                      required
                    >
                      <option value="" disabled>Select a profile</option>
                      {clientListings.map((listing) => (
                        <option key={listing.id} value={listing.id}>{listing.title}</option>
                      ))}
                    </Select>
                  </FormField>
                  <p id="booking-client-listing-hint" className="mt-1.5 text-xs text-foreground-600 font-label">
                    Choose one profile to continue. The host will receive a link to your public profile in their booking emails.
                  </p>
                </>
              ) : clientListing ? (
                <p className="text-xs text-foreground-700 font-label [overflow-wrap:anywhere]">
                  Your public listing <strong className="text-primary-900">{clientListing.title}</strong> will be shared with the host.
                </p>
              ) : profileLookup?.unavailable ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground-600 font-label">
                  <p>Your listings couldn’t be loaded.</p>
                  <button
                    type="button"
                    className="font-semibold text-primary-800 underline underline-offset-2"
                    onClick={() => {
                      setAccountListings(null);
                      setProfileLookupAttempt((current) => current + 1);
                    }}
                  >
                    Try again
                  </button>
                </div>
              ) : (
                <p className="text-xs text-foreground-600 font-label">
                  {!profileAccount ? (
                    <><a href={`/auth/login?redirect=${encodeURIComponent(`/listings/${slug}`)}`} className="font-semibold text-primary-800 underline underline-offset-2">Sign in</a> to book with your public listing profile.</>
                  ) : !profileLookup ? (
                    "Checking for public listings you can share…"
                  ) : "There aren’t any other published listings on this account to share."}
                </p>
              )}
            </div>
            <FormField label="Your name" htmlFor="booking-name" required error={fieldErrors.name}>
              <Input id="booking-name" name="name" autoComplete="name" value={form.name} onChange={update("name")} placeholder="Full name" required />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Email" htmlFor="booking-email" required error={fieldErrors.email}>
                <Input id="booking-email" name="email" type="email" autoComplete="email" value={form.email} onChange={update("email")} placeholder="you@email.com" required />
              </FormField>
              <FormField label="Phone" htmlFor="booking-phone" required error={fieldErrors.phone}>
                <Input id="booking-phone" name="phone" type="tel" autoComplete="tel" value={form.phone} onChange={update("phone")} placeholder="+1 (767) 555-0100" required />
              </FormField>
            </div>
            <BookingPriceCalendar
              basePriceCents={basePriceCents}
              rules={normalizedRules}
              mode={isRental ? "range" : "single"}
              selectedStart={isRental ? form.checkIn : form.preferredDate}
              selectedEnd={isRental ? form.checkOut : ""}
              onSelect={(start, end) => {
                clearFieldErrors(...(isRental ? ["checkIn", "checkOut"] : ["preferredDate"]));
                setForm((current) => isRental
                  ? { ...current, checkIn: start, checkOut: end }
                  : { ...current, preferredDate: start });
              }}
              unitLabel={isRental ? rateUnit : priceUnit === "minute" ? "minute" : priceUnit === "hour" ? "hour" : "meeting"}
              endDateIsCheckout={isRental}
              minimumDate={bookingToday}
              showRates={isRental || !usesOtherTimezone || !variablePricing}
            />
            {isRental ? <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label={rateUnit === "night" ? "Check-in" : "Start date"} htmlFor="booking-check-in" required error={fieldErrors.checkIn}>
                <Input
                  id="booking-check-in"
                  type="date"
                  min={bookingToday}
                  value={form.checkIn}
                  onChange={(event) => {
                    const checkIn = event.target.value;
                    clearFieldErrors("checkIn", "checkOut");
                    setForm((current) => ({
                      ...current,
                      checkIn,
                      checkOut: checkoutForFlatRateStart(checkIn, normalizedRules),
                    }));
                  }}
                  required
                />
              </FormField>
              <FormField label={rateUnit === "night" ? "Check-out" : "End date"} htmlFor="booking-check-out" required error={fieldErrors.checkOut}>
                <Input
                  id="booking-check-out"
                  type="date"
                  min={form.checkIn || bookingToday}
                  value={form.checkOut}
                  onChange={(event) => {
                    clearFieldErrors("checkOut");
                    setForm((current) => ({
                      ...current,
                      checkOut: checkoutAfterFlatRateSelection(current.checkIn, event.target.value, normalizedRules),
                    }));
                  }}
                  required
                />
              </FormField>
            </div> : (
              <>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))] gap-3">
                  <FormField label="Preferred date" htmlFor="booking-date" required error={fieldErrors.preferredDate}>
                    <Input id="booking-date" type="date" min={bookingToday} value={form.preferredDate} onChange={update("preferredDate")} aria-describedby="booking-timezone-note" required />
                  </FormField>
                  <FormField label="Preferred time" htmlFor="booking-time" required error={fieldErrors.preferredTime}>
                    <BookingTimePicker
                      id="booking-time"
                      value={form.preferredTime}
                      onChange={(preferredTime) => setFieldValue("preferredTime", preferredTime)}
                      aria-describedby="booking-timezone-note"
                    />
                  </FormField>
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] items-end gap-3">
                  <FormField label="Meeting length" htmlFor="booking-duration" required>
                    <Select id="booking-duration" value={selectedDuration} onChange={update("durationMinutes")} required>
                      {durationOptions.map((minutes) => <option key={minutes} value={minutes}>{formatDuration(minutes)}</option>)}
                    </Select>
                  </FormField>
                  <BookingTimezoneSelect
                    id="booking-timezone"
                    label="Booking time zone"
                    defaultLabel={bookingTimeZoneLabel(hostTimezone, appointment?.instant)}
                    defaultTimezone={hostTimezone}
                    value={selectedTimezone}
                    onChange={changeAppointmentTimezone}
                    disabled={sending || (isLiveApi && !configuredTimezone)}
                    describedBy="booking-timezone-note"
                  />
                </div>
                <div className="space-y-1 rounded-lg bg-primary-50 px-3 py-2 text-xs [overflow-wrap:anywhere]" aria-live="polite">
                  <p id="booking-timezone-note" className="text-foreground-700">
                    Dates and times use {bookingTimeZoneLabel(appointmentTimezone, appointment?.instant)}.
                    {usesOtherTimezone && variablePricing && " Your rate follows the host’s date."}
                  </p>
                  {usesOtherTimezone && appointment?.status === "valid" && (
                    <p className="font-semibold text-primary-900">
                      Host time · {appointment.date} at {appointment.time} · {bookingTimeZoneLabel(hostTimezone, appointment.instant)}
                    </p>
                  )}
                </div>
              </>
            )}
            {isRental && units > 0 && (
              <div className="flex items-center justify-between rounded-lg bg-primary-50 px-4 py-3 text-sm font-label">
                <span>{formatStayRange(form.checkIn, form.checkOut)} · {units} {unitLabel} · rates shown on calendar</span>
                <strong className="text-primary-900">Total {formatPrice(totalCents)}</strong>
              </div>
            )}
            {!isRental && hasDateSelection && (
              <div className="flex items-center justify-between rounded-lg bg-primary-50 px-4 py-3 text-sm font-label">
                <span>{new Date(`${form.preferredDate}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} · {formatDuration(selectedDuration)}</span>
                <strong className="text-primary-900">{totalCents > 0 ? formatPrice(totalCents) : "Free"}</strong>
              </div>
            )}
            <FormField label="Notes & Preferences" htmlFor="booking-notes" required error={fieldErrors.notes}>
              <Textarea id="booking-notes" rows={3} value={form.notes} onChange={update("notes")} placeholder="What do you need, how many people, or anything that helps them prepare…" required />
            </FormField>
            {reminderPreferences && availableNotificationConfig?.channels?.length > 0 && (
              <details className="rounded-lg border border-background-200 px-3.5 py-3">
                <summary className="cursor-pointer text-sm font-semibold text-foreground-900">Booking Notifications & Reminders</summary>
                <div className="mt-3 space-y-2">
                  <p className="text-xs text-foreground-600">Optional reminders begin once the booking is confirmed. You’ll still receive essential booking emails.</p>
                  <BookingReminderPreferences
                    value={reminderPreferences}
                    onChange={(preferences) => setReminderDraft({ slug, account: profileAccount, savedForAccount, preferences })}
                    config={availableNotificationConfig}
                    disabled={sending}
                  />
                </div>
              </details>
            )}
            {isPaid && (
              <label className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs font-label cursor-pointer transition-colors ${termsAccepted ? "border-primary-200 bg-primary-50 text-foreground-700" : "border-accent-200 bg-accent-50/40 text-foreground-800"}`}>
                <input
                  type="checkbox"
                  className="mt-0.5 rounded border-background-300"
                  checked={termsAccepted}
                  onChange={(event) => setTermsAccepted(event.target.checked)}
                  aria-required="true"
                  required
                />
                <span>
                  I agree to the{" "}
                  <a
                    href="/terms#paid-booking"
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary-700 hover:text-primary-800 font-semibold underline underline-offset-2"
                  >
                    Paid Booking Terms
                  </a>
                  <span className="text-accent-600" aria-hidden="true"> *</span>
                  {!termsAccepted && <span className="mt-1 block text-[11px] font-semibold text-accent-700">Required before continuing to payment.</span>}
                </span>
              </label>
            )}
          </div>
          {error && <p className="text-xs text-accent-600 font-label mt-3">{error}</p>}
          <Button type="submit" variant="primary" icon="ri-calendar-check-line" iconPosition="left" disabled={sending || profileLookupBlocked || (isPaid && !termsAccepted)} className="w-full mt-4">
            {sending ? "Starting…" : isPaid && isRental && units === 0 ? "Select rental dates" : isPaid ? `Continue to payment${usesOtherTimezone && !hasDateSelection ? "" : ` · ${formatPrice(totalCents)}`}` : "Send booking request"}
          </Button>
        </form>
      )}

      {step === "choosePayment" && paymentConfig && (
        <div>
          <p className="text-sm text-foreground-700 font-label mb-4">
            {isRental ? "Your selected rental dates are held pending payment." : "Your requested time is held pending payment."} Choose how to pay.
          </p>
          <div className="flex items-center justify-between gap-4 rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 mb-4 font-label">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-primary-700">Amount to pay</p>
              <p className="text-sm text-foreground-600 mt-0.5">
                {isRental ? `${formatStayRange(form.checkIn, form.checkOut)} · ${units} ${unitLabel}` : `${new Date(`${form.preferredDate}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · ${formatDuration(selectedDuration)}`}
              </p>
            </div>
            <strong className="font-heading text-xl text-primary-900 whitespace-nowrap">{formatPrice(paymentAmountCents)}</strong>
          </div>
          {error && <p className="text-xs text-accent-600 font-label mb-3">{error}</p>}
          {paymentConfig.stripeEnabled && (
            <Button variant="primary" onClick={startCard} disabled={sending} className="w-full" icon="ri-bank-card-line" iconPosition="left">
              {sending ? "Starting…" : `Pay ${formatPrice(paymentAmountCents)} with card`}
            </Button>
          )}
          {paymentConfig.stripeEnabled && paymentConfig.paypalEnabled && (
            <div className="flex items-center gap-3 my-4 text-xs text-foreground-500 font-label">
              <span className="h-px bg-background-200 flex-1" />or<span className="h-px bg-background-200 flex-1" />
            </div>
          )}
          {paymentConfig.paypalEnabled && (
            <PaypalButton
              clientId={paymentConfig.paypalClientId}
              createOrder={async () => {
                const result = await createBookingPaypalOrder(booking.bookingId, booking.accessToken);
                return { orderId: booking.bookingId, paypalOrderId: result.paypalOrderId };
              }}
              captureOrder={() => captureBookingPaypalOrder(booking.bookingId, booking.accessToken)}
              onSuccess={(_, result) => finish(result)}
              onError={(message) => setError(message)}
            />
          )}
        </div>
      )}

      {step === "card" && clientSecret && paymentConfig && (
        <Elements stripe={getStripe(paymentConfig.stripePublishableKey)} options={{ clientSecret }}>
          <BookingCardPayment booking={booking} amountCents={paymentAmountCents} onSuccess={finish} />
        </Elements>
      )}
    </div>
  );
}
