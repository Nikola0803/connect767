import { useId, useState } from "react";
import {
  cancelOwnerBookingReminder,
  getOwnerBookingNotifications,
  getOwnerListingNotificationPreferences,
  inheritOwnerListingNotificationPreferences,
  saveOwnerBookingNotificationPreferences,
  saveOwnerListingNotificationPreferences,
} from "../../data/ownerBookingNotifications";
import { useAsync } from "../../hooks/useAsync";
import BookingNotificationHistory from "../booking/BookingNotificationHistory";
import BookingReminderPreferences from "../booking/BookingReminderPreferences";
import BookingTimezoneSelect from "../booking/BookingTimezoneSelect";
import Button from "../ui/Button";
import { FormField, Select } from "../ui/FormField";

function PreferencesEditor({ config, load, save, inherit, cancel, listingDefault = false, readOnly = false }) {
  const id = useId();
  const { data, loading, error, reload } = useAsync(load, []);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [timezoneDraft, setTimezoneDraft] = useState(null);
  const [operation, setOperation] = useState(null);
  const [message, setMessage] = useState("");
  const [submitError, setSubmitError] = useState("");
  const state = saved ?? data;
  const preferences = draft ?? state?.preferences ?? config.defaults;
  const bookingTimezone = timezoneDraft ?? state?.bookingTimezone ?? "";

  const commit = async (action, notice, reminderId = null) => {
    setOperation({ reminderId });
    setSubmitError("");
    setMessage("");
    try {
      const result = await action();
      setSaved(result);
      if (reminderId === null) {
        setDraft(null);
        setTimezoneDraft(null);
      }
      setMessage(notice);
    } catch (err) {
      setSubmitError(err.message || "Couldn't update notification preferences.");
    } finally {
      setOperation(null);
    }
  };

  if (loading) return <p role="status" className="py-3 text-sm text-foreground-600">Loading notification preferences…</p>;
  if (error || !state) {
    return (
      <div className="flex flex-wrap items-center gap-2 py-3 text-sm">
        <p role="alert" className="text-foreground-800">Couldn't load notification preferences.</p>
        <Button variant="outline" size="sm" onClick={reload}>Try again</Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {inherit && !readOnly && (
        <p className="text-sm text-foreground-700">
          {state.inherited ? "This booking uses your listing defaults." : "This booking has its own notification preferences."}
        </p>
      )}
      {state.contact?.email && (
        <p className="break-words text-sm text-foreground-700">
          Email <strong>{state.contact.email}</strong> · {state.contact.emailVerified ? "Verified" : "Verification pending"}
        </p>
      )}
      {!readOnly && <form onSubmit={(event) => {
        event.preventDefault();
        void commit(() => save(preferences, bookingTimezone), "Notification preferences saved.");
      }} className="space-y-4">
        {listingDefault && (
          <fieldset disabled={operation !== null} className="min-w-0">
            <BookingTimezoneSelect
              id={`${id}-booking-timezone`}
              label="Listing booking time zone"
              defaultLabel="Use the site time zone"
              value={bookingTimezone}
              onChange={(value) => { setTimezoneDraft(value); setMessage(""); setSubmitError(""); }}
            />
            <p className="mt-1.5 text-xs text-foreground-600">Applies to new bookings for this listing.</p>
          </fieldset>
        )}
        <BookingReminderPreferences
          value={preferences}
          onChange={(value) => { setDraft(value); setMessage(""); setSubmitError(""); }}
          config={config}
          disabled={operation !== null}
          showEvents
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" className="min-h-11" disabled={operation !== null || (!draft && timezoneDraft === null)}>
            Save preferences
          </Button>
          {inherit && !state.inherited && (
            <Button
              variant="outline"
              size="sm"
              className="min-h-11"
              disabled={operation !== null}
              onClick={() => commit(inherit, "Listing defaults restored.")}
            >
              Use listing defaults
            </Button>
          )}
        </div>
        {message && <p role="status" className="text-sm text-primary-800">{message}</p>}
        {submitError && <p role="alert" className="text-sm text-red-700">{submitError}</p>}
      </form>}
      {cancel && (
        <BookingNotificationHistory
          history={state.history}
          busyId={operation ? (operation.reminderId ?? "") : null}
          onCancel={readOnly ? undefined : (reminderId) => commit(() => cancel(reminderId), "Reminder canceled.", reminderId)}
        />
      )}
    </div>
  );
}

export default function BookingOwnerNotifications({ listings, config }) {
  const id = useId();
  const [opened, setOpened] = useState(false);
  const [selectedListingId, setSelectedListingId] = useState("");
  const listing = listings.find((item) => String(item.id) === selectedListingId) ?? listings[0];

  if (!config || !listing) return null;

  return (
    <section aria-labelledby={id} className="mb-5 rounded-xl border border-primary-200 bg-primary-50/45 p-4">
      <h3 id={id} className="font-heading text-base font-semibold text-foreground-950">Booking Notifications &amp; Reminders</h3>
      <details onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }} className="mt-2">
        <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold text-primary-800">Listing notification defaults</summary>
        {opened && (
          <div className="space-y-4 py-2">
            <p className="text-sm text-foreground-700">
              Choose how you receive booking updates and reminders from this listing.
            </p>
            {listings.length > 1 ? (
              <FormField label="Listing" htmlFor={`${id}-listing`}>
                <Select id={`${id}-listing`} value={String(listing.id)} onChange={(event) => setSelectedListingId(event.target.value)}>
                  {listings.map(({ id: listingId, title }) => <option key={listingId} value={listingId}>{title}</option>)}
                </Select>
              </FormField>
            ) : <p className="text-sm font-semibold text-foreground-900">{listing.title}</p>}
            <PreferencesEditor
              key={listing.id}
              config={config}
              listingDefault
              load={() => getOwnerListingNotificationPreferences(listing.id)}
              save={(preferences, bookingTimezone) => saveOwnerListingNotificationPreferences(listing.id, preferences, bookingTimezone)}
            />
          </div>
        )}
      </details>
    </section>
  );
}

export function BookingOwnerNotificationDetails({ booking, config }) {
  const [opened, setOpened] = useState(false);
  if (!config) return null;
  return (
    <details onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }} className="mt-4 border-t border-background-200 pt-2">
      <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold text-primary-800">Notifications and reminder history</summary>
      {opened && (
        <div className="pt-2">
          <PreferencesEditor
            config={config}
            readOnly={booking.archived || !["pending", "confirmed"].includes(booking.status)}
            load={() => getOwnerBookingNotifications(booking.id)}
            save={(preferences) => saveOwnerBookingNotificationPreferences(booking.id, preferences)}
            inherit={() => inheritOwnerListingNotificationPreferences(booking.id)}
            cancel={(reminderId) => cancelOwnerBookingReminder(booking.id, reminderId)}
          />
        </div>
      )}
    </details>
  );
}
