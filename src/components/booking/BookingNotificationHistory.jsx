const statuses = {
  scheduled: "Scheduled",
  processing: "Processing",
  sent: "Sent",
  delivered: "Delivered",
  failed: "Failed",
  canceled: "Canceled",
  cancelled: "Canceled",
};

const events = {
  requested: "Booking request",
  awaiting_approval: "Awaiting approval",
  awaiting_payment: "Awaiting payment",
  confirmed: "Booking confirmed",
  reminder: "Booking reminder",
  rescheduled: "Booking rescheduled",
  canceled: "Booking canceled",
  rejected: "Booking rejected",
  completed: "Booking completed",
  payment_received: "Payment received",
};
const channels = { email: "Email", in_app: "Connect767 in-app", sms: "SMS", whatsapp: "WhatsApp", push: "Push" };

const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(date);
};

export default function BookingNotificationHistory({ history = [], onCancel, busyId = null }) {
  return (
    <section aria-label="Notification history" className="space-y-2">
      <h4 className="text-sm font-semibold text-foreground-950">Notification history</h4>
      {history.length === 0 ? (
        <p className="text-sm text-foreground-600">No notifications for this booking yet.</p>
      ) : (
        <ul className="divide-y divide-background-200 rounded-lg border border-background-200 bg-background-50">
          {history.map((row) => {
            const scheduled = statuses[row.status] === "Scheduled";
            const time = scheduled ? row.scheduledAt : (row.updatedAt || row.scheduledAt);
            const date = formatDate(time);
            return (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3 text-sm">
                <div className="min-w-0">
                  <p className="break-words font-semibold text-foreground-900">{events[row.event] || "Booking update"}</p>
                  <p className="break-words text-xs text-foreground-700">
                    {[channels[row.channel], statuses[row.status] || row.status].filter(Boolean).join(" · ")}
                    {date && <> · <time dateTime={time}>{date}</time></>}
                  </p>
                </div>
                {row.canCancel && onCancel && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    className="min-h-11 cursor-pointer rounded-md px-2 font-medium text-accent-800 underline underline-offset-2 disabled:opacity-60"
                    onClick={() => onCancel(row.id)}
                    aria-label={date ? `Cancel reminder for ${date}` : "Cancel reminder"}
                  >
                    {busyId === row.id ? "Canceling…" : "Cancel reminder"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
