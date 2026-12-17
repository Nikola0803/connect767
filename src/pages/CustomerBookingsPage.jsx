import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ListingQuickEditNotice, listingQuickEditPath } from "../components/ListingQuickEditLinks";
import BookingAlertsInbox from "../components/booking/BookingAlertsInbox";
import BookingCalendarActions from "../components/booking/BookingCalendarActions";
import BookingNotificationHistory from "../components/booking/BookingNotificationHistory";
import BookingReminderPreferences from "../components/booking/BookingReminderPreferences";
import { useNetwork } from "../components/network/useNetwork";
import Button from "../components/ui/Button";
import {
  bookingNotificationConfigForAccount,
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
import { useAsync } from "../hooks/useAsync";
import { useAuth } from "../hooks/useAuth";
import { formatBookingSchedule } from "../lib/bookingCalendar";
import { isLiveApi } from "../lib/config";

const MANAGE_PATH = "/my-bookings";
const BOOKING_ID = /^[1-9]\d{0,17}$/;
const GUEST_TOKEN = /^[A-Za-z0-9._~-]{1,4096}$/;
const FINISHED_STATUSES = ["canceled", "cancelled", "completed", "declined", "expired", "rejected"];
const STATUS_LABELS = {
  canceled: "Canceled",
  cancelled: "Canceled",
  completed: "Completed",
  confirmed: "Confirmed",
  declined: "Declined",
  expired: "Expired",
  pending: "Awaiting approval",
  rejected: "Declined",
};

function parseGuestAccess(hash) {
  const params = new URLSearchParams(hash.slice(1));
  const id = params.get("booking");
  const token = params.get("token");
  return BOOKING_ID.test(id || "") && GUEST_TOKEN.test(token || "") ? { id, token } : null;
}

function bookingPageLink(id) {
  return MANAGE_PATH + "?booking=" + encodeURIComponent(id);
}

function statusLabel(booking) {
  if (booking.status === "pending" && ["unpaid", "pending"].includes(booking.paymentStatus)) return "Awaiting payment";
  return STATUS_LABELS[booking.status] || "Booking request";
}

function isUpcoming(booking) {
  return !booking.archived && !FINISHED_STATUSES.includes(booking.status) && Date.parse(booking.endUtc || booking.startUtc) > Date.now();
}

function httpsMeetingUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

function AccountReminderDefaults({ config }) {
  const { data, loading, error } = useAsync(getCustomerReminderDefaults, []);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [saveError, setSaveError] = useState("");
  const preferences = draft || data?.preferences;

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setNotice("");
    setSaveError("");
    try {
      const result = await saveCustomerReminderDefaults(preferences);
      setDraft(result.preferences);
      setNotice("Account preferences saved.");
    } catch (error) {
      setSaveError(error.message || "We couldn't save your preferences.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-background-200 bg-background-50 p-4 sm:p-6">
      <h2 className="font-heading text-xl text-foreground-950">Booking Notifications & Reminders</h2>
      <p className="mt-1 text-sm text-foreground-600">
        Set defaults for optional reminders. You can customize each booking and still receive essential booking emails.
      </p>
      {loading && <p className="mt-3 text-sm" role="status">Loading preferences…</p>}
      {error && <p className="mt-3 text-sm text-accent-800" role="alert">We couldn’t load your preferences.</p>}
      {preferences && (
        <form onSubmit={save} className="mt-4 space-y-3">
          <BookingReminderPreferences value={preferences} onChange={(value) => { setDraft(value); setNotice(""); }} config={config} disabled={saving} />
          <Button type="submit" disabled={saving}>Save account preferences</Button>
          {notice && <p role="status" className="text-sm text-primary-800">{notice}</p>}
          {saveError && <p role="alert" className="text-sm text-accent-800">{saveError}</p>}
        </form>
      )}
    </section>
  );
}

function BookingReminderSettings({ booking, token, config }) {
  const request = useAsync(() => getCustomerBookingNotifications(booking.id, token), [booking.id, token]);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const settings = saved || request.data;
  const preferences = draft || settings?.preferences;
  const canSave = !booking.archived && !FINISHED_STATUSES.includes(booking.status);

  const save = async (selection) => {
    setSaving(true);
    setMessage("");
    setError("");
    try {
      setSaved(await saveCustomerBookingNotifications(booking.id, selection, token));
      setDraft(null);
      setMessage("Booking preferences saved.");
    } catch (error) {
      setError(error.message || "We couldn't save your preferences.");
    } finally {
      setSaving(false);
    }
  };

  const cancelReminder = async (id) => {
    setBusyId(id);
    setMessage("");
    setError("");
    try {
      setSaved(await cancelCustomerBookingReminder(booking.id, id, token));
      setMessage("Reminder canceled.");
    } catch (error) {
      setError(error.message || "We couldn't cancel the reminder.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="rounded-xl border border-background-200 bg-background-50 p-4 sm:p-6">
      <h2 className="font-heading text-xl text-foreground-950">Booking Notifications & Reminders</h2>
      <p className="mt-1 text-sm text-foreground-600">You’ll still receive essential booking emails.</p>
      {settings?.contact?.email && (
        <p className="mt-2 break-words text-sm text-foreground-600">
          Email for this booking {settings.contact.email}
          {settings.contact.emailVerified && <span className="ml-2 font-semibold text-primary-800">Verified</span>}
        </p>
      )}
      {request.loading && <p className="mt-3 text-sm" role="status">Loading reminders…</p>}
      {request.error && <p className="mt-3 text-sm text-accent-800" role="alert">We couldn’t load reminders for this booking.</p>}
      {canSave && preferences && config?.channels?.length > 0 && (
        <form onSubmit={(event) => { event.preventDefault(); save({ preferences }); }} className="mt-4 space-y-3">
          {settings.inherited && !token && <p className="text-sm text-foreground-600">This booking uses your account defaults.</p>}
          <BookingReminderPreferences value={preferences} onChange={(value) => { setDraft(value); setMessage(""); }} config={config} disabled={saving || busyId !== null} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving || busyId !== null}>Save booking preferences</Button>
            {!settings.inherited && !token && (
              <Button variant="outline" disabled={saving || busyId !== null} onClick={() => save({ inherit: true })}>Use account defaults</Button>
            )}
          </div>
        </form>
      )}
      {message && <p role="status" className="mt-3 text-sm text-primary-800">{message}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-accent-800">{error}</p>}
      {settings && (
        <div className="mt-5">
          <BookingNotificationHistory history={settings.history} onCancel={saving || !canSave ? undefined : cancelReminder} busyId={busyId} />
        </div>
      )}
    </section>
  );
}

function CustomerBookingDetail({ id, token, config }) {
  const { data, loading, error } = useAsync(() => getCustomerBooking(id, token), [id, token]);
  const [updatedBooking, setUpdatedBooking] = useState(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const booking = updatedBooking || data;
  if (loading) return <p role="status">Loading booking…</p>;
  if (!booking || error) {
    return <p role="alert">{token ? "This booking link is invalid or has expired. Open the most recent link from your booking email." : "We couldn’t open this booking."}</p>;
  }
  const meetingUrl = httpsMeetingUrl(booking.meetingUrl);

  const cancel = async () => {
    setCanceling(true);
    setCancelError("");
    try {
      const result = await cancelCustomerBooking(id, token);
      setUpdatedBooking({ ...booking, ...(result.booking || result), canCancel: false });
      setConfirmingCancel(false);
    } catch (error) {
      setCancelError(error.message || "We couldn't cancel this booking.");
    } finally {
      setCanceling(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-background-200 bg-background-50 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="break-words font-heading text-2xl text-foreground-950">{booking.listingTitle}</h2>
            <p className="mt-1 text-sm text-foreground-600">Booking #{booking.id} · {statusLabel(booking)}</p>
          </div>
          {booking.listingSlug && <Button to={"/listings/" + encodeURIComponent(booking.listingSlug)} variant="outline">View listing</Button>}
        </div>
        <p className="mt-3 text-sm font-medium text-foreground-900">{formatBookingSchedule(booking)}</p>
        {booking.status === "confirmed" && (
          <>
            <BookingCalendarActions booking={booking} managementUrl={token ? MANAGE_PATH : bookingPageLink(booking.id)} className="mt-4" />
            {meetingUrl && <Button href={meetingUrl} target="_blank" rel="noreferrer" className="mt-4">Join meeting</Button>}
            {booking.meetingInstructions && <p className="mt-3 whitespace-pre-wrap break-words text-sm text-foreground-700">{booking.meetingInstructions}</p>}
          </>
        )}
        {booking.canCancel && (
          <div className="mt-4">
            {confirmingCancel ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="w-full text-sm">Cancel this booking and its scheduled reminders?</p>
                <Button variant="accent" onClick={cancel} disabled={canceling}>Confirm cancellation</Button>
                <Button variant="outline" onClick={() => setConfirmingCancel(false)} disabled={canceling}>Keep booking</Button>
              </div>
            ) : <Button variant="outline" onClick={() => setConfirmingCancel(true)}>Cancel booking</Button>}
          </div>
        )}
        {cancelError && <p className="mt-2 text-sm text-accent-800" role="alert">{cancelError}</p>}
      </section>
      <BookingReminderSettings key={booking.status} booking={booking} token={token} config={config} />
    </div>
  );
}

function BookingGroup({ heading, bookings }) {
  if (!bookings.length) return null;
  return (
    <section>
      <h2 className="mb-3 font-heading text-xl text-foreground-950">{heading}</h2>
      <ul className="space-y-2">
        {bookings.map((booking) => (
          <li key={booking.id}>
            <Link to={bookingPageLink(booking.id)} className="block rounded-xl border border-background-200 bg-background-50 p-4 hover:border-primary-300">
              <p className="break-words font-semibold text-foreground-950">{booking.listingTitle}</p>
              <p className="mt-1 text-sm text-foreground-700">{formatBookingSchedule(booking)}</p>
              <p className="mt-1 text-sm text-primary-800">#{booking.id} · {statusLabel(booking)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CustomerBookingList({ config }) {
  const { data, loading, error } = useAsync(getCustomerBookings, []);
  const bookings = data?.bookings || [];
  const upcoming = bookings.filter(isUpcoming).sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
  const previous = bookings.filter((booking) => !upcoming.includes(booking));
  return (
    <div className="space-y-5">
      {loading && <p role="status">Loading bookings…</p>}
      {error && <p role="alert">We couldn’t load your bookings.</p>}
      {!loading && !error && !bookings.length && <p>You don’t have any bookings yet.</p>}
      <BookingGroup heading="Upcoming bookings" bookings={upcoming} />
      <BookingGroup heading="Booking history" bookings={previous} />
      {config?.channels?.some(({ id }) => id === "in_app") && <BookingAlertsInbox audience="customer" />}
      {config?.channels?.length > 0 && <AccountReminderDefaults config={config} />}
    </div>
  );
}

function ListingBookingSettings() {
  const { available, authenticated, ready, profiles, actorId, identityError, refreshIdentities } = useNetwork();
  if (!available || !authenticated) return null;
  if (!ready) return <p role="status" className="mb-4 text-sm text-foreground-600">Loading your listings…</p>;
  if (identityError) {
    return <p role="alert" className="mb-4 text-sm text-foreground-700">
      {identityError} <button type="button" onClick={refreshIdentities} className="min-h-11 font-semibold underline">Retry</button>
    </p>;
  }

  const listings = profiles.filter(({ slug }) => slug);
  if (!listings.length) return null;
  const active = listings.find(({ id }) => Number(id) === actorId);
  const ordered = active ? [active, ...listings.filter((listing) => listing !== active)] : listings;

  return (
    <section aria-labelledby="my-bookings-settings" className="mb-5 rounded-xl border border-background-200 bg-background-50 p-4 sm:p-5">
      <h2 id="my-bookings-settings" className="font-heading text-xl text-foreground-950">Booking settings</h2>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {ordered.map(({ id, slug, title }) => (
          <li key={id}>
            <Link
              to={listingQuickEditPath(slug, "bookings", "bookings")}
              aria-label={`Edit booking settings for ${title}`}
              className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-background-200 px-3 py-2 text-sm font-medium text-foreground-800 hover:bg-background-100"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
              <i className="ri-arrow-right-s-line shrink-0" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function CustomerBookingsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, email } = useAuth();
  const [guest, setGuest] = useState(() => {
    const access = parseGuestAccess(location.hash);
    return access && { ...access, revision: 0 };
  });
  const { data: config } = useAsync(getBookingNotificationConfig, []);
  const selected = new URLSearchParams(location.search).get("booking");
  const id = guest?.id || (BOOKING_ID.test(selected || "") ? selected : "");
  const signedIn = isAuthenticated && !guest;
  const availableNotificationConfig = bookingNotificationConfigForAccount(config, signedIn);
  const login = "/auth/login?redirect=" + encodeURIComponent(id ? bookingPageLink(id) : MANAGE_PATH);

  useEffect(() => {
    if (!location.hash) return;
    const access = parseGuestAccess(location.hash);
    if (access) {
      setGuest((current) => current?.id === access.id && current?.token === access.token
        ? current
        : { ...access, revision: (current?.revision ?? 0) + 1 });
    }
    navigate({ pathname: MANAGE_PATH, search: location.search }, { replace: true });
  }, [location.hash, location.search, navigate]);

  return (
    <div className="mx-auto min-h-[62vh] max-w-4xl px-4 pb-10 pt-20 sm:px-6 md:pt-24">
      {id && signedIn && <Link to={MANAGE_PATH} className="mb-3 inline-flex text-sm font-semibold text-primary-800">Back to My Bookings</Link>}
      <h1 className="mb-5 font-heading text-3xl text-foreground-950">{guest ? "Manage booking" : "My Bookings"}</h1>
      {!isLiveApi ? <p>Booking management is available when Connect767 is connected to the directory.</p> : (
        id && (guest || signedIn) ? <CustomerBookingDetail key={guest ? id + ":guest:" + guest.revision : id + ":account:" + (email || "")} id={id} token={guest?.token} config={availableNotificationConfig} /> :
        signedIn ? <>
          <ListingQuickEditNotice className="mb-4" />
          <ListingBookingSettings />
          <CustomerBookingList key={email} config={availableNotificationConfig} />
        </> :
        <div className="space-y-3">
          <p>Sign in to see your bookings. If you booked as a guest, open the secure link in your booking email.</p>
          <Button to={login}>Sign in</Button>
        </div>
      )}
    </div>
  );
}
