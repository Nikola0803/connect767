import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { getNetworkList } from "../../data/network";
import Button from "../ui/Button";
import { useNetwork } from "./useNetwork";

const emptyMessages = {
  connections: "You have no professional connections yet.",
  incoming: "You have no incoming connection requests.",
  sent: "You have no sent connection requests.",
  followers: "No public profile followers to display.",
  following: "No followed profiles to display.",
  blocked: "You have no blocked profiles.",
};

const rowActions = {
  incoming: [["accept", "Accept"], ["decline", "Decline"]],
  sent: [["cancel", "Cancel request"]],
  connections: [["disconnect", "Remove connection"]],
  following: [["unfollow", "Unfollow"]],
  blocked: [["unblock", "Unblock"]],
};

function NetworkListItem({ profile, actions = [], showProfileType }) {
  const { changeRelationship } = useNetwork();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function update(action) {
    setBusy(action);
    setError("");
    try {
      await changeRelationship(profile.id, action);
    } catch (issue) {
      setError(issue.message || "Could not update this relationship.");
    } finally {
      setBusy("");
    }
  }

  return (
    <li className="grid min-w-0 gap-3 px-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-4">
      {profile.slug ? <Link to={`/listings/${encodeURIComponent(profile.slug)}`} className="flex min-h-11 min-w-0 items-center gap-3 rounded-lg font-semibold text-foreground-900 hover:text-primary-800 hover:underline focus-visible:outline-2 focus-visible:outline-primary-600">
        <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-primary-100 text-sm text-primary-800" aria-hidden="true">
          {profile.photo ? <img src={profile.photo} alt="" loading="lazy" className="h-full w-full object-cover" /> : profile.title.slice(0, 1)}
        </span>
        <span className="min-w-0 break-words">
          {profile.title}
          {showProfileType && <span className="block text-xs font-normal text-foreground-600">{profile.type === "personal" ? "Professional profile" : "Business listing"}</span>}
        </span>
      </Link> : <span className="font-semibold text-foreground-800">{profile.title}</span>}
      {actions.length > 0 && <div className="flex flex-wrap gap-2">
        {actions.map(([action, label], index) => (
          <Button key={action} type="button" size="sm" variant={action === "accept" && index === 0 ? "primary" : "outline"} className="min-h-11" disabled={Boolean(busy)} onClick={() => update(action)} aria-label={`${label} · ${profile.title}`}>
            {busy === action ? "Working…" : label}
          </Button>
        ))}
      </div>}
      {error && <p className="text-sm text-red-700 sm:col-span-2" role="alert">{error}</p>}
    </li>
  );
}

export default function NetworkList({ kind, profileId, manageable = false }) {
  const { actorId, ready, revision, scope } = useNetwork();
  const searchId = useId();
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const resultKey = JSON.stringify([scope, kind, profileId, search, page, revision, refresh]);
  const data = result?.key === resultKey ? result.data : null;
  const error = result?.key === resultKey ? result.error : "";

  useEffect(() => {
    if (!ready) return undefined;
    const controller = new AbortController();
    getNetworkList({ actorId, profileId, kind, search, page }, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        if (page > 1 && !response?.items?.length) setPage((value) => value - 1);
        else setResult({ key: resultKey, data: response ?? { items: [] } });
      })
      .catch((issue) => {
        if (!controller.signal.aborted) setResult({ key: resultKey, error: issue.message || "This list could not load." });
      });
    return () => controller.abort();
  }, [actorId, kind, page, profileId, ready, resultKey, search]);

  function submitSearch(event) {
    event.preventDefault();
    setPage(1);
    setSearch(input.trim());
  }

  return (
    <div className="min-w-0 space-y-3">
      <form onSubmit={submitSearch} role="search" className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label className="sr-only" htmlFor={searchId}>Search profiles</label>
          <input id={searchId} type="search" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Search profiles" maxLength={80} className="min-h-11 w-full rounded-lg border border-background-300 bg-background-50 px-3 text-base text-foreground-900 focus-visible:outline-2 focus-visible:outline-primary-600" />
        </div>
        <Button type="submit" variant="outline" className="min-h-11">Search</Button>
      </form>
      {error && <div role="alert" className="rounded-lg border border-background-300 p-3 text-sm text-foreground-800">
        {error} <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => setRefresh((value) => value + 1)}>Retry</Button>
      </div>}
      {!error && !data && <p className="py-3 text-sm text-foreground-600" role="status">Loading profiles…</p>}
      {data?.items?.length === 0 && <p className="rounded-lg border border-dashed border-background-300 p-4 text-sm text-foreground-600" role="status">
        {search ? "No profiles match your search." : emptyMessages[kind]}
      </p>}
      {data?.items?.length > 0 && <ul className="divide-y divide-background-200 rounded-xl border border-background-200 bg-background-50">
        {data.items.map((profile) => <NetworkListItem key={profile.id} profile={profile} actions={manageable ? rowActions[kind] : undefined} showProfileType={!profileId} />)}
      </ul>}
      {data && (page > 1 || data.hasMore) && <nav aria-label="Relationship list pagination" className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
        <span className="text-sm text-foreground-600" aria-live="polite">Page {page}</span>
        <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={!data.hasMore} onClick={() => setPage((value) => value + 1)}>Next</Button>
      </nav>}
    </div>
  );
}
