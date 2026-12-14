import { useEffect, useId, useRef, useState } from "react";
import { authRedirectHref } from "../../lib/authReturnPath";
import Button from "../ui/Button";
import { NetworkIdentityPicker } from "./NetworkProvider";
import { useNetwork } from "./useNetwork";
import NetworkList from "./NetworkList";

const reports = [
  ["spam", "Spam"],
  ["misleading", "Misleading profile"],
  ["harassment", "Harassment"],
  ["inappropriate", "Inappropriate content"],
  ["other", "Other"],
];

function ProfileOptions({ status, update, busy, message }) {
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const reportId = useId();
  if (status.owner || (status.blocked && !status.canUnblock)) return null;

  return (
    <details className="max-w-full self-start">
      <summary className="flex min-h-11 cursor-pointer items-center rounded-lg px-3 text-sm font-semibold text-foreground-700 hover:bg-background-100 focus-visible:outline-2 focus-visible:outline-primary-600">Profile options</summary>
      <div className="space-y-3 rounded-xl border border-background-200 bg-background-50 p-3 text-sm text-foreground-800">
        {status.canUnblock ? (
          <Button type="button" variant="outline" className="min-h-11" disabled={Boolean(busy)} onClick={() => update("unblock")}>Unblock</Button>
        ) : (
          <>
            {confirmBlock ? (
              <div className="space-y-2">
                <p>Blocking removes follows and connections and cancels requests between both accounts.</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="accent" className="min-h-11" disabled={Boolean(busy)} onClick={async () => { if (await update("block")) setConfirmBlock(false); }}>Confirm block</Button>
                  <Button type="button" variant="outline" className="min-h-11" disabled={Boolean(busy)} onClick={() => setConfirmBlock(false)}>Cancel</Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="outline" className="min-h-11" disabled={Boolean(busy)} onClick={() => setConfirmBlock(true)}>Block account</Button>
            )}
            <form onSubmit={(event) => { event.preventDefault(); update("report", { reason: reportReason }); }} className="flex flex-wrap items-end gap-2 border-t border-background-200 pt-3">
              <div className="min-w-0 flex-1">
                <label htmlFor={reportId} className="mb-1 block text-sm font-semibold">Report reason</label>
                <select id={reportId} value={reportReason} onChange={(event) => setReportReason(event.target.value)} required className="min-h-11 w-full rounded-lg border border-background-300 bg-background-50 px-2">
                  <option value="">Choose a reason</option>
                  {reports.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <Button type="submit" variant="outline" className="min-h-11" disabled={Boolean(busy) || !reportReason || message === "Report submitted."}>Report profile</Button>
            </form>
          </>
        )}
      </div>
    </details>
  );
}

function ConnectionActions({ status, authenticated, signIn, update, busy }) {
  const disabled = Boolean(busy);
  const options = { type: "button", disabled, className: "min-h-11" };
  if (status.type !== "personal" || status.owner || status.blocked) return null;
  if (!authenticated) return <Button to={signIn} variant="outline" className="min-h-11" aria-label="Sign in to connect">Connect</Button>;
  if (status.connectionState === "incoming") return <>
    <span className="inline-flex min-h-11 items-center rounded-lg bg-primary-50 px-3 text-sm font-semibold text-primary-900">Connection request</span>
    <Button {...options} aria-label="Accept connection request" onClick={() => update("accept")}>Accept</Button>
    <Button {...options} aria-label="Decline connection request" variant="outline" onClick={() => update("decline")}>Decline</Button>
  </>;
  if (status.connectionState === "pending" || status.connectionState === "connected") {
    const isPending = status.connectionState === "pending";
    return <>
      <span className="inline-flex min-h-11 items-center rounded-lg bg-primary-50 px-3 text-sm font-semibold text-primary-900">{isPending ? "Request Pending" : "Connected"}</span>
      <Button {...options} variant="outline" onClick={() => update(isPending ? "cancel" : "disconnect")}>{isPending ? "Cancel request" : "Remove connection"}</Button>
    </>;
  }
  if (status.canConnect) return <Button {...options} variant="outline" onClick={() => update("connect")}>Connect</Button>;
  return null;
}

export default function ProfileNetworkActions({ profile, compact = false, showIdentity = !compact, className = "" }) {
  const { available, authenticated, scope, actorId, ready, profiles, statuses, revision, loadStatus, changeRelationship } = useNetwork();
  const id = Number(profile?.id);
  const entry = statuses?.[id];
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [list, setList] = useState("");
  const currentRequest = useRef(`${scope}:${id}`);
  currentRequest.current = `${scope}:${id}`;
  const listRegionId = useId();

  useEffect(() => {
    if (available && id) loadStatus(id);
  }, [available, id, loadStatus, revision]);

  useEffect(() => {
    setBusy("");
    setMessage("");
    setError("");
    setList("");
  }, [id, scope]);

  if (!available || !id || !profile?.slug) return null;
  if (!entry) return compact ? null : <p className={`text-sm text-foreground-600 ${className}`} role="status">Loading profile network…</p>;
  if (entry.error) return compact ? null : <div className={`flex flex-wrap items-center gap-2 text-sm ${className}`} role="alert">
    Profile network could not load.
    <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => loadStatus(id, true)}>Retry</Button>
  </div>;
  const status = entry.data;
  if (!status || (compact && (status.owner || status.blocked || (authenticated && !status.canFollow && !status.viewerFollowing)))) return null;
  const profilePath = `/listings/${encodeURIComponent(profile.slug)}`;
  const signInToFollow = authRedirectHref("login", profilePath, { member: true });
  const signInToConnect = authRedirectHref("login", profilePath);

  async function update(action, extra) {
    if (busy) return false;
    const key = currentRequest.current;
    setBusy(action);
    setError("");
    setMessage("");
    try {
      const result = await changeRelationship(id, action, extra);
      if (currentRequest.current !== key) return false;
      if (result?.reported) setMessage("Report submitted.");
      if (action === "block") setList("");
      return Boolean(result);
    } catch (issue) {
      if (currentRequest.current === key) setError(issue.message || "Could not update this relationship.");
      return false;
    } finally {
      if (currentRequest.current === key) setBusy("");
    }
  }

  const follow = !status.owner && !status.blocked && (
    authenticated ? (status.canFollow || status.viewerFollowing) && (
      <Button type="button" size={compact ? "sm" : "md"} variant={status.viewerFollowing ? "outline" : "primary"} className="min-h-11" disabled={!ready || Boolean(busy)} aria-pressed={Boolean(status.viewerFollowing)} title={status.viewerFollowing ? "Unfollow this profile" : undefined} onClick={() => update(status.viewerFollowing ? "unfollow" : "follow")}>
        {status.viewerFollowing ? "Following" : "Follow"}
      </Button>
    ) : (
      <Button to={signInToFollow} size={compact ? "sm" : "md"} variant="outline" className="min-h-11" aria-label={`Sign in to follow ${profile.title}`}>Follow</Button>
    )
  );

  if (compact) return <div className={className}>
    {status.type === "personal" && <span className="mr-auto text-xs font-semibold text-primary-800">Professional profile</span>}
    {follow}
    {error && <p className="mt-1 text-xs text-red-700" role="alert">{error}</p>}
  </div>;

  const toggleList = (next) => setList((current) => current === next ? "" : next);
  const counts = [["followers", status.followers], ["following", status.following]];
  return (
    <section aria-label="Profile network" className={`min-w-0 space-y-3 rounded-xl border border-background-200 bg-background-50 p-3 sm:p-4 ${className}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-sm font-semibold text-primary-900">{status.type === "personal" ? "Professional profile" : "Business listing"}</span>
        {!status.blocked && counts.map(([kind, total]) => {
          const label = `${total} ${kind === "followers" ? (total === 1 ? "follower" : "followers") : "following"}`;
          return status.canViewLists ? (
            <button key={kind} type="button" className="inline-flex min-h-11 cursor-pointer items-center rounded-lg text-sm font-semibold text-foreground-800 hover:underline focus-visible:outline-2 focus-visible:outline-primary-600" onClick={() => toggleList(kind)} aria-expanded={list === kind} aria-controls={listRegionId}>{label}</button>
          ) : <span key={kind} className="text-sm text-foreground-700">{label}</span>;
        })}
      </div>
      {showIdentity && authenticated && !status.owner && <NetworkIdentityPicker />}
      {(!status.owner || follow) && <div className="flex flex-wrap items-start gap-2">
        {follow}
        <ConnectionActions status={status} authenticated={authenticated} signIn={signInToConnect} update={update} busy={busy} />
        {authenticated && <ProfileOptions key={scope} status={status} update={update} busy={busy} message={message} />}
      </div>}
      {authenticated && status.type === "personal" && !status.owner && !status.blocked && status.connectionState === "none" && !status.canConnect && actorId === 0 && (
        <p className="text-sm text-foreground-600">
          {profiles.some((item) => item.type === "personal") ? "Choose a professional identity to send a connection request." : "You need a published professional profile to send a connection request."}{" "}
          {!profiles.some((item) => item.type === "personal") && <Button to="/dashboard/network?tab=settings" size="sm" variant="ghost" className="min-h-11">Manage profiles</Button>}
        </p>
      )}
      {status.blocked && <p className="text-sm text-foreground-700">{status.canUnblock ? "You blocked this account." : "Network interactions are unavailable for this profile."}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="text-sm text-primary-800">{message}</p>}
      <div id={listRegionId} hidden={!list || !status.canViewLists} className="min-w-0">
        {list && status.canViewLists && <NetworkList key={`${scope}:${list}`} kind={list} profileId={id} />}
      </div>
    </section>
  );
}
