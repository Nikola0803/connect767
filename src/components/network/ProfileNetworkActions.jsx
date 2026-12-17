import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { authRedirectHref } from "../../lib/authReturnPath";
import Button from "../ui/Button";
import { useNetwork } from "./useNetwork";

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
    <details className="shrink-0" onKeyDown={(event) => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary aria-label="Profile options" title="Profile options" className="flex h-11 w-8 @[26rem]:w-11 cursor-pointer list-none items-center justify-center rounded-lg text-foreground-700 hover:bg-background-100 focus-visible:outline-2 focus-visible:outline-primary-600 [&::-webkit-details-marker]:hidden">
        <i className="ri-more-line text-xl" aria-hidden="true" />
      </summary>
      <div className="absolute right-0 top-full z-20 mt-1 w-72 max-w-full space-y-2 rounded-xl border border-background-200 bg-background-50 p-3 text-sm text-foreground-800 shadow-lg">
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
              <Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={Boolean(busy)} onClick={() => setConfirmBlock(true)}>Block account</Button>
            )}
            <form onSubmit={(event) => { event.preventDefault(); update("report", { reason: reportReason }); }} className="space-y-2 border-t border-background-200 pt-3">
              <label htmlFor={reportId} className="block text-sm font-semibold">Report reason</label>
              <select id={reportId} value={reportReason} onChange={(event) => setReportReason(event.target.value)} required className="min-h-11 w-full rounded-lg border border-background-300 bg-background-50 px-2">
                <option value="">Choose a reason</option>
                {reports.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <Button type="submit" variant="outline" size="sm" className="min-h-11" disabled={Boolean(busy) || !reportReason || message === "Report submitted."}>Report profile</Button>
            </form>
          </>
        )}
      </div>
    </details>
  );
}

function ConnectionActions({ status, authenticated, signIn, update, busy }) {
  const disabled = Boolean(busy);
  const options = { type: "button", size: "sm", disabled, className: "min-h-11" };
  if (status.type !== "personal" || status.owner || status.blocked) return null;
  if (!authenticated) return <Button to={signIn} variant="outline" size="sm" className="min-h-11" aria-label="Sign in to connect">Connect</Button>;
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

export default function ProfileNetworkActions({ profile, directoryCard = false, compact = directoryCard, className = "" }) {
  const { available, authenticated, scope, actorId, ready, profiles, statuses, revision, loadStatus, changeRelationship } = useNetwork();
  const id = Number(profile?.id);
  const entry = statuses?.[id];
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const currentRequest = useRef(`${scope}:${id}`);
  currentRequest.current = `${scope}:${id}`;

  useEffect(() => {
    if (available && id) loadStatus(id);
  }, [available, id, loadStatus, revision]);

  useEffect(() => {
    setBusy("");
    setMessage("");
    setError("");
  }, [id, scope]);

  if (!available || !id || !profile?.slug) return null;
  if (!entry) return compact ? null : <span className="sr-only" role="status">Loading profile network…</span>;
  if (entry.error) return compact ? null : <div className={`flex basis-full flex-wrap items-center gap-2 text-sm ${className}`} role="alert">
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
      return Boolean(result);
    } catch (issue) {
      if (currentRequest.current === key) setError(issue.message || "Could not update this relationship.");
      return false;
    } finally {
      if (currentRequest.current === key) setBusy("");
    }
  }

  const following = Boolean(authenticated && status.viewerFollowing);
  const followLabel = following ? "Following" : "Follow";
  const followProps = authenticated ? {
    type: "button",
    disabled: !ready || Boolean(busy),
    "aria-pressed": following,
    title: following ? "Unfollow this profile" : undefined,
    onClick: () => update(following ? "unfollow" : "follow"),
  } : {
    to: signInToFollow,
    "aria-label": `Sign in to follow ${profile.title}`,
  };

  if (directoryCard) {
    const Follow = authenticated ? "button" : Link;
    return (
      <>
        <Follow
          {...followProps}
          className="relative z-30 inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-primary-200 px-3.5 text-[clamp(0.78rem,4cqw,0.94rem)] font-semibold text-primary-700 transition-colors hover:bg-primary-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-11 @max-[18rem]:px-2.5 @[21rem]:h-10 @[21rem]:px-4 disabled:cursor-wait disabled:opacity-50 aria-pressed:border-primary-300 aria-pressed:bg-primary-50"
        >
          <i aria-hidden="true" className={`${following ? "ri-check-line" : "ri-add-line"} text-sm @max-[16rem]:hidden`} />
          {followLabel}
        </Follow>
        {status.type === "personal" && <span className="order-last basis-full text-xs font-semibold text-primary-800">Professional profile</span>}
        {error && <p className="order-last basis-full text-xs text-red-700" role="alert">{error}</p>}
      </>
    );
  }

  const follow = !status.owner && !status.blocked && (!authenticated || status.canFollow || following) && (
    <Button
      aria-label={followLabel}
      {...followProps}
      title={followProps.title || followLabel}
      size={compact ? "sm" : "md"}
      variant={authenticated && !following ? "primary" : "outline"}
      className={compact ? "min-h-11" : "profile-action profile-follow"}
    >
      {!compact && <i className={following ? "ri-user-follow-line" : "ri-user-add-line"} aria-hidden="true" />}
      <span>{followLabel}</span>
    </Button>
  );

  if (compact) return <div className={className}>
    {status.type === "personal" && <span className="mr-auto text-xs font-semibold text-primary-800">Professional profile</span>}
    {follow}
    {error && <p className="mt-1 text-xs text-red-700" role="alert">{error}</p>}
  </div>;

  const hasProfessionalActor = profiles.some((item) => Number(item.id) === actorId && item.type === "personal");
  return (
    <>
      {follow}
      {authenticated && <ProfileOptions key={scope} status={status} update={update} busy={busy} message={message} />}
      {status.type === "personal" && (
        <div className="flex basis-full flex-wrap items-center gap-2 empty:hidden">
          <ConnectionActions status={status} authenticated={authenticated} signIn={signInToConnect} update={update} busy={busy} />
        </div>
      )}
      {authenticated && status.type === "personal" && !status.owner && !status.blocked && status.connectionState === "none" && !status.canConnect && !hasProfessionalActor && (
        <p className="basis-full text-sm text-foreground-600">
          {profiles.some((item) => item.type === "personal") ? "Switch to a professional listing in the account menu to connect." : "You need a published professional profile to connect."}{" "}
          {!profiles.some((item) => item.type === "personal") && <Button to="/dashboard/network?tab=settings" size="sm" variant="ghost" className="min-h-11">Manage profiles</Button>}
        </p>
      )}
      {status.blocked && <p className="basis-full text-sm text-foreground-700">{status.canUnblock ? "You blocked this account." : "Network interactions are unavailable for this profile."}</p>}
      {error && <p role="alert" className="basis-full text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="basis-full text-sm text-primary-800">{message}</p>}
    </>
  );
}
