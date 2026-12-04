import { useId, useState } from "react";
import { setBookingStatus } from "../../data/repository";
import { cancelOwnerBooking, rescheduleOwnerBooking } from "../../data/ownerBookingNotifications";
import { bookingRateUnit, isRentalBookingType } from "../../lib/bookingTypes";
import Button from "../ui/Button";
import { FormField, Input } from "../ui/FormField";

function RescheduleForm({ booking, onSave, onDismiss, saving }) {
  const id = useId();
  const rental = isRentalBookingType(booking.bookingType);
  const nightly = (booking.rateUnit || bookingRateUnit(booking.bookingType)) === "night";
  const currentStart = rental ? booking.checkIn : booking.preferredDate;
  const currentEnd = rental ? booking.checkOut : booking.preferredTime;
  const [start, setStart] = useState(currentStart || "");
  const [end, setEnd] = useState(currentEnd || "");
  const invalidEnd = rental && end && start && end <= start;
  const startLabel = rental ? (nightly ? "New check-in date" : "New start date") : "New date";
  const endLabel = rental ? (nightly ? "New check-out date" : "New end date") : "New time";

  return (
    <form
      className="mt-3 grid gap-3 rounded-lg border border-background-200 bg-background-50 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(rental ? { checkIn: start, checkOut: end } : { preferredDate: start, preferredTime: end });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={startLabel} htmlFor={`${id}-start`}>
          <Input id={`${id}-start`} type="date" value={start} onChange={(event) => setStart(event.target.value)} required />
        </FormField>
        <FormField label={endLabel} htmlFor={`${id}-end`} error={invalidEnd ? "Choose a date after the start date." : undefined}>
          <Input
            id={`${id}-end`}
            type={rental ? "date" : "time"}
            value={end}
            onChange={(event) => setEnd(event.target.value)}
            required
          />
        </FormField>
      </div>
      {booking.timezone && <p className="text-xs text-foreground-600">Time zone · {booking.timezone.replaceAll("_", " ")}</p>}
      {booking.paymentStatus === "paid" && <p className="text-xs text-foreground-600">Choose a schedule with the same total as the original booking.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" className="min-h-11" disabled={saving || Boolean(invalidEnd) || (start === currentStart && end === currentEnd)}>
          {rental ? "Save new dates" : "Save new time"}
        </Button>
        <Button variant="ghost" size="sm" className="min-h-11" disabled={saving} onClick={onDismiss}>
          {rental ? "Keep current dates" : "Keep current time"}
        </Button>
      </div>
    </form>
  );
}

export default function BookingOwnerActions({ booking, onChange, disabled }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { canCancel, canReschedule, canComplete } = booking;
  if (booking.archived || (!canCancel && !canReschedule && !canComplete)) return null;

  const save = async (action, message) => {
    setSaving(true);
    setError("");
    try {
      await action();
      setEditing(false);
      onChange(message);
    } catch (err) {
      setError(err.message || "Couldn't update this booking.");
    } finally {
      setSaving(false);
    }
  };

  const close = () => { setEditing(false); setError(""); };
  return (
    <div className="mt-3 min-w-0">
      <div className="flex flex-wrap gap-2">
        {canReschedule && (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            aria-expanded={editing}
            disabled={disabled || saving}
            onClick={() => { setEditing(!editing); setError(""); }}
          >
            Reschedule
          </Button>
        )}
        {canCancel && (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            disabled={disabled || saving}
            onClick={() => {
              if (window.confirm("Cancel this booking and its outstanding reminders?")) {
                void save(() => cancelOwnerBooking(booking.id), "Booking canceled.");
              }
            }}
          >
            Cancel booking
          </Button>
        )}
        {canComplete && (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            disabled={disabled || saving}
            onClick={() => save(() => setBookingStatus(booking.id, "completed"), "Booking marked complete.")}
          >
            Mark complete
          </Button>
        )}
      </div>
      {canReschedule && editing && (
        <RescheduleForm
          booking={booking}
          saving={disabled || saving}
          onDismiss={close}
          onSave={(preferences) => save(() => rescheduleOwnerBooking(booking.id, preferences), "Booking rescheduled.")}
        />
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
