import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { getCommunityNotifications, markCommunityNotificationsRead } from "../../data/repository";
import { useAsync } from "../../hooks/useAsync";
import Button from "../ui/Button";

function bookingLink(bookingId, audience) {
  if (!/^[1-9]\d{0,17}$/.test(String(bookingId ?? ""))) return null;
  return audience === "owner"
    ? `/dashboard?booking=${bookingId}#bookings-rentals`
    : `/my-bookings?booking=${bookingId}`;
}

function dateLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
}

export default function BookingAlertsInbox({ audience }) {
  const id = useId();
  const { data, loading, error, reload } = useAsync(() => getCommunityNotifications(50), []);
  const [readIds, setReadIds] = useState(() => new Set());
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState("");
  const alerts = (data?.notifications || []).filter((item) => item.type === "booking_notice" && item.payload?.audience === audience);
  const isRead = (alert) => alert.read || readIds.has(alert.id);
  const unread = alerts.filter((alert) => !isRead(alert) && Number.isSafeInteger(alert.id) && alert.id > 0);

  const markRead = async (ids) => {
    if (!ids.length) return;
    setMarking(true);
    setMarkError("");
    try {
      await markCommunityNotificationsRead(ids);
      setReadIds((previous) => new Set([...previous, ...ids]));
    } catch (err) {
      setMarkError(err.message || "Couldn't mark booking alerts as read.");
    } finally {
      setMarking(false);
    }
  };

  return (
    <details className="min-w-0 rounded-xl border border-background-200 bg-background-50 px-4">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-primary-900" aria-controls={id}>
        Booking alerts
        {unread.length > 0 && (
          <span className="ml-2 rounded-full bg-primary-100 px-2 py-1 text-xs text-primary-900">
            {unread.length} unread
          </span>
        )}
      </summary>
      <div id={id} className="space-y-2 pb-3">
        {loading && <p role="status" className="text-sm text-foreground-600">Loading booking alerts…</p>}
        {error && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <p role="alert">Couldn't load your booking alerts.</p>
            <Button variant="outline" size="sm" onClick={reload}>Try again</Button>
          </div>
        )}
        {!loading && !error && !alerts.length && <p className="text-sm text-foreground-600">No booking alerts yet.</p>}
        {markError && <p role="alert" className="text-sm text-red-700">{markError}</p>}
        {unread.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            disabled={marking}
            onClick={() => markRead(unread.map(({ id: alertId }) => alertId))}
          >
            Mark booking alerts as read
          </Button>
        )}
        {alerts.length > 0 && (
          <ul className="divide-y divide-background-200 text-sm">
            {alerts.map((alert) => {
              const { bookingId, title } = alert.payload;
              const path = bookingLink(bookingId, audience);
              const date = dateLabel(alert.createdAt);
              return (
                <li key={alert.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-foreground-950">{title || "Booking update"}</p>
                    {(date || !isRead(alert)) && (
                      <p className="text-xs text-foreground-600">
                        {!isRead(alert) && <span className="font-semibold text-primary-800">Unread{date ? " · " : ""}</span>}
                        {date && <time dateTime={alert.createdAt}>{date}</time>}
                      </p>
                    )}
                  </div>
                  {path && (
                    <Link to={path} className="inline-flex min-h-11 items-center font-semibold text-primary-800 underline underline-offset-2">
                      View booking #{bookingId}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}
