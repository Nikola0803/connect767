import { lazy, Suspense, useEffect } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { authRedirectHref, returnPathFor } from "../../lib/authReturnPath";
import { DASHBOARD_FRAME_ACCENT, DASHBOARD_OVERVIEW_SURFACE } from "../dashboard/dashboardStyles";
import { NetworkIdentityPicker } from "./NetworkProvider";
import { useNetwork } from "./useNetwork";
import NetworkList from "./NetworkList";
import NetworkSettings from "./NetworkSettings";

const NetworkAlertsInbox = lazy(() => import("../community/NetworkAlertsInbox"));
const views = [
  ["connections", "Connections"],
  ["incoming", "Incoming requests"],
  ["sent", "Sent requests"],
  ["followers", "Followers"],
  ["following", "Following"],
  ["blocked", "Blocked"],
  ["alerts", "Notifications"],
  ["settings", "Settings"],
];

export default function MyNetworkPage() {
  const { available, authenticated, ready, profiles, actorId, setActorId, scope, refreshIdentities } = useNetwork();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const requestedActor = params.get("actorId");
  const selected = views.find(([kind]) => kind === params.get("tab")) || views[0];
  const [kind, label] = selected;

  useEffect(() => {
    if (available && authenticated) refreshIdentities();
  }, [authenticated, available, refreshIdentities]);

  useEffect(() => {
    if (!ready || !authenticated || !requestedActor) return;
    const requested = Number(requestedActor);
    if (profiles.some(({ id }) => Number(id) === requested) && actorId !== requested) setActorId(requested);
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("actorId");
      return next;
    }, { replace: true });
  }, [actorId, authenticated, profiles, ready, requestedActor, setActorId, setParams]);

  if (!authenticated) return <Navigate to={authRedirectHref("login", returnPathFor(location))} replace />;

  return (
    <div className="min-h-screen bg-background-50 px-4 pb-14 pt-24 sm:px-6 md:pt-28">
      <div className={`mx-auto max-w-5xl space-y-5 p-4 sm:space-y-6 sm:p-7 ${DASHBOARD_OVERVIEW_SURFACE} ${DASHBOARD_FRAME_ACCENT}`}>
        <Link to="/dashboard" className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-primary-800 hover:underline focus-visible:outline-2 focus-visible:outline-primary-600"><i className="ri-arrow-left-line" aria-hidden="true" /> Dashboard</Link>
        <h1 className="font-heading text-3xl font-semibold text-foreground-950 md:text-4xl">My Network</h1>
        {!available ? <p className="text-sm text-foreground-700">My Network is unavailable until a Connect767 CMS is connected.</p> : (
          <>
            <NetworkIdentityPicker />
            <nav aria-label="My Network views" className="flex flex-wrap gap-1 border-b border-background-200 pb-3">
              {views.map(([value, title]) => (
                <Link key={value} to={`?tab=${value}`} aria-current={kind === value ? "page" : undefined} className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-foreground-800 hover:bg-background-100 focus-visible:outline-2 focus-visible:outline-primary-600 aria-[current=page]:bg-primary-100 aria-[current=page]:text-primary-950">
                  {title}
                </Link>
              ))}
            </nav>
            <section aria-labelledby="network-section-title" className="min-w-0 space-y-3">
              <h2 id="network-section-title" className="font-heading text-xl font-semibold text-foreground-950">{label}</h2>
              {kind === "settings" ? <NetworkSettings key={scope} /> : kind === "alerts" ? (
                <Suspense fallback={<p role="status" className="text-sm">Loading notifications…</p>}><NetworkAlertsInbox /></Suspense>
              ) : <NetworkList key={`${scope}:${kind}`} kind={kind} manageable />}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
