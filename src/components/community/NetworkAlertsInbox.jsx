import { useState } from "react";
import { Link } from "react-router-dom";
import { getNetworkNotifications } from "../../data/network";
import { markCommunityNotificationsRead } from "../../data/repository";
import { useAsync } from "../../hooks/useAsync";
import Button from "../ui/Button";

function listingPath(slug) {
  return typeof slug === "string" && /^[a-z0-9%-]+$/i.test(slug) ? `/listings/${slug}` : "";
}

function describeAlert(alert) {
  const actor = alert.actor && alert.actor !== "Connect767 member" ? alert.actor : "A Connect767 member";
  const { actorSlug, targetId, targetSlug, targetTitle } = alert.payload || {};
  const actorPath = listingPath(actorSlug);
  const targetPath = listingPath(targetSlug);
  if (alert.type === "network_request") {
    const actorParam = Number.isSafeInteger(targetId) && targetId > 0 ? `&actorId=${targetId}` : "";
    return { text: `${actor} sent a connection request.`, to: `/dashboard/network?tab=incoming${actorParam}`, label: "View request" };
  }
  if (alert.type === "network_accepted") {
    return { text: `${actor} accepted your connection request.`, to: actorPath, label: "View profile" };
  }
  return {
    text: `${actor} followed ${targetTitle || "your profile"}.`,
    to: actorPath || targetPath,
    label: actorPath ? "View follower profile" : "View your profile",
  };
}

export default function NetworkAlertsInbox() {
  const [page, setPage] = useState(1);
  const [marking, setMarking] = useState(false);
  const [status, setStatus] = useState("");
  const [markError, setMarkError] = useState("");
  const { data, loading, error, reload } = useAsync(() => getNetworkNotifications(20, page), [page]);
  const alerts = data?.page && data.page !== page ? [] : data?.notifications || [];
  const unread = alerts.filter((alert) => !alert.read);

  async function markRead(ids) {
    setMarking(true);
    setStatus("");
    setMarkError("");
    try {
      await markCommunityNotificationsRead(ids);
      setStatus(ids.length === 1 ? "Alert marked as read." : "Alerts marked as read.");
      reload();
    } catch (requestError) {
      setMarkError(requestError.message || "Your network alerts could not be marked as read.");
    } finally {
      setMarking(false);
    }
  }

  return (
    <details className="min-w-0 rounded-xl border border-background-200 bg-white px-4">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-primary-900">
        Network alerts
        {data?.unread > 0 && <span className="ml-2 rounded-full bg-primary-100 px-2 py-1 text-xs">{data.unread} unread</span>}
      </summary>
      <div className="space-y-2 pb-3 text-sm">
        {loading && <p role="status" className="text-foreground-600">Loading network alerts…</p>}
        {error && <div><p role="alert">Couldn't load your network alerts.</p><Button variant="outline" size="sm" className="min-h-11" onClick={reload}>Try again</Button></div>}
        {!loading && !error && !alerts.length && <p className="text-foreground-600">No network alerts yet.</p>}
        {status && <p role="status" className="text-primary-800">{status}</p>}
        {markError && <p role="alert" className="text-red-700">{markError}</p>}
        {unread.length > 1 && <Button variant="outline" size="sm" className="min-h-11" disabled={marking || loading} onClick={() => markRead(unread.map(({ id }) => id))}>Mark this page as read</Button>}
        {alerts.length > 0 && (
          <ul className="divide-y divide-background-200">
            {alerts.map((alert) => {
              const { text, to, label } = describeAlert(alert);
              return (
                <li key={alert.id} className="py-2">
                  <p className={`break-words ${alert.read ? "text-foreground-700" : "font-semibold text-foreground-950"}`}>
                    {text}
                    {!alert.read && <span className="ml-2 text-xs text-primary-800">Unread</span>}
                  </p>
                  {(to || !alert.read) && (
                    <div className="flex flex-wrap gap-x-3 text-xs font-semibold text-primary-800">
                      {to && <Link className="inline-flex min-h-11 items-center underline" to={to}>{label}</Link>}
                      {!alert.read && <button type="button" className="min-h-11 underline" disabled={marking || loading} aria-label={`Mark as read. ${text}`} onClick={() => markRead([alert.id])}>Mark as read</button>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {(page > 1 || data?.hasMore) && (
          <nav aria-label="Network alert pages" className="flex flex-wrap items-center gap-x-3 text-xs font-semibold text-primary-800">
            <button type="button" className="min-h-11 underline disabled:opacity-40" disabled={loading || marking || page === 1} onClick={() => setPage(page - 1)}>Previous alerts</button>
            <button type="button" className="min-h-11 underline disabled:opacity-40" disabled={loading || marking || !data?.hasMore} onClick={() => setPage(page + 1)}>More alerts</button>
          </nav>
        )}
      </div>
    </details>
  );
}
