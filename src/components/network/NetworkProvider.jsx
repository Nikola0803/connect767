import { useCallback, useEffect, useId, useRef, useState } from "react";
import { getNetworkIdentities, getNetworkStatus, mutateNetwork } from "../../data/network";
import { useAuth } from "../../hooks/useAuth";
import { getStoredUser } from "../../lib/apiClient";
import { isLiveApi } from "../../lib/config";
import { NetworkContext, useNetwork } from "./useNetwork";

const emptyProfiles = [];
const statusFreshForMs = 30_000;

function selectedActor(key) {
  try {
    return Number(sessionStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function storeActor(key, actorId) {
  try {
    sessionStorage.setItem(key, String(actorId));
  } catch {
    // The current tab can still use the selection when storage is unavailable.
  }
}

export function NetworkProvider({ children }) {
  const { isAuthenticated, email } = useAuth();
  const account = isAuthenticated ? String(getStoredUser()?.id || email || "") : "";
  const storageKey = `c767_network_identity_${account}`;
  const [enabled, setEnabled] = useState(false);
  const [identity, setIdentity] = useState(null);
  const [selection, setSelection] = useState(null);
  const [revision, setRevision] = useState(0);
  const [statuses, setStatuses] = useState({});
  const identities = identity?.account === account ? identity : null;
  const profiles = identities?.profiles || emptyProfiles;
  const remembered = selection?.account === account ? selection.actorId : selectedActor(storageKey);
  const actorId = isAuthenticated && profiles.some(({ id }) => Number(id) === remembered) ? remembered : 0;
  const ready = !isAuthenticated || Boolean(identities);
  const scope = `${isAuthenticated ? account || "signed-in" : "guest"}:${actorId}`;
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const pending = useRef(new Map());
  const requested = useRef(new Map());
  const busy = useRef(new Set());
  const [identityRefresh, setIdentityRefresh] = useState(0);

  const enable = useCallback(() => setEnabled(true), []);
  const refreshIdentities = useCallback(() => {
    requested.current.clear();
    setIdentityRefresh((value) => value + 1);
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!isLiveApi || !enabled || !isAuthenticated) return undefined;
    let current = true;
    getNetworkIdentities()
      .then((data) => {
        if (current) setIdentity({ account, profiles: data?.profiles ?? [], error: "" });
      })
      .catch((error) => {
        if (current) setIdentity({ account, profiles: emptyProfiles, error: error.message || "Your profiles could not load." });
      });
    return () => { current = false; };
  }, [account, enabled, identityRefresh, isAuthenticated]);

  useEffect(() => {
    for (const key of requested.current.keys()) {
      if (!key.startsWith(`${scope}|`)) requested.current.delete(key);
    }
  }, [scope]);

  const loadStatus = useCallback((profileId, retry = false) => {
    const id = Number(profileId);
    if (!isLiveApi || !id || !ready) return;
    const key = `${scope}|${id}`;
    const now = Date.now();
    const lastRequest = requested.current.get(key);
    if (lastRequest !== undefined && now - lastRequest < statusFreshForMs && !retry) return;
    requested.current.set(key, now);
    if (retry) {
      setStatuses((previous) => activeScope.current !== scope ? previous : {
        scope,
        profiles: { ...(previous.scope === scope ? previous.profiles : {}), [id]: undefined },
      });
    }
    if (pending.current.has(scope)) {
      pending.current.get(scope).add(id);
      return;
    }
    const batch = new Set([id]);
    pending.current.set(scope, batch);
    queueMicrotask(async () => {
      pending.current.delete(scope);
      if (activeScope.current !== scope) return;
      const ids = [...batch];
      for (let start = 0; start < ids.length; start += 40) {
        if (activeScope.current !== scope) return;
        const group = ids.slice(start, start + 40);
        const entries = {};
        try {
          const result = await getNetworkStatus(group, actorId);
          for (const itemId of group) entries[itemId] = { data: result?.profiles?.[itemId] || null };
        } catch (error) {
          for (const itemId of group) entries[itemId] = { error: error.message || "Network status could not load." };
        }
        setStatuses((previous) => activeScope.current !== scope ? previous : {
          scope,
          profiles: { ...(previous.scope === scope ? previous.profiles : {}), ...entries },
        });
      }
    });
  }, [actorId, ready, scope]);

  const changeRelationship = useCallback(async (profileId, action, extra) => {
    const key = `${scope}|${profileId}`;
    if (busy.current.has(key)) return;
    busy.current.add(key);
    try {
      const result = await mutateNetwork(actorId, profileId, action, extra);
      if (activeScope.current === scope) {
        setStatuses((previous) => ({
          scope,
          profiles: { ...(previous.scope === scope ? previous.profiles : {}), [profileId]: { data: result } },
        }));
        setRevision((value) => value + 1);
      }
      return result;
    } finally {
      busy.current.delete(key);
    }
  }, [actorId, scope]);

  const setActorId = useCallback((id) => {
    const next = Number(id);
    if (next !== 0 && !profiles.some((profile) => Number(profile.id) === next)) return;
    setSelection({ account, actorId: next });
    storeActor(storageKey, next);
  }, [account, profiles, storageKey]);

  return (
    <NetworkContext.Provider value={{
      available: isLiveApi, authenticated: isAuthenticated, ready, profiles, actorId, setActorId, enable, scope,
      statuses: statuses.scope === scope ? statuses.profiles : {},
      revision, loadStatus, changeRelationship, refreshIdentities,
      identityError: identities?.error || "",
    }}>
      {children}
    </NetworkContext.Provider>
  );
}

export function NetworkIdentityPicker({ className = "", inAccountMenu = false }) {
  const { available, authenticated, ready, profiles, actorId, setActorId, identityError, refreshIdentities } = useNetwork();
  const id = useId();
  if (!available || !authenticated || (inAccountMenu && ready && !profiles.length && !identityError)) return null;
  if (!ready) return <p className={`text-sm text-foreground-600 ${className}`} role="status">Loading your profiles…</p>;
  return (
    <div className={className}>
      <div className={inAccountMenu ? "space-y-1" : "flex flex-col items-start gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2"}>
        <label htmlFor={id} className="block text-sm font-semibold text-foreground-800">{inAccountMenu ? "Switch listing" : "Acting as"}</label>
        <select id={id} value={actorId} onChange={(event) => setActorId(event.target.value)} className={`min-h-11 w-full min-w-0 max-w-full rounded-lg border border-background-300 bg-background-50 px-3 text-sm text-foreground-900 focus-visible:outline-2 focus-visible:outline-primary-600 ${inAccountMenu ? "truncate" : "sm:w-auto"}`}>
          <option value={0}>Private account</option>
          {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.title} · {profile.type === "personal" ? "Professional" : "Business"}</option>)}
        </select>
      </div>
      {identityError && <p role="alert" className="mt-1 text-sm text-foreground-700">{identityError} <button type="button" onClick={refreshIdentities} className="min-h-11 font-semibold underline">Retry</button></p>}
    </div>
  );
}
