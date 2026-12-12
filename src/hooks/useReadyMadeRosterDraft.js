import { useEffect, useRef, useState } from "react";
import { getStoredToken, getStoredUser } from "../lib/apiClient";
import {
  emptyRosterDraft,
  loadReadyMadeRosterDraft,
  saveReadyMadeRosterDraft,
} from "../lib/readyMadeRosterDraft";

function currentScope() {
  const token = getStoredToken();
  if (!token) return "guest";
  const id = getStoredUser()?.id;
  return id ? "account:" + id : token.startsWith("local-dev-token.") ? "demo" : "";
}

export default function useReadyMadeRosterDraft(enabled) {
  const [scope, setScope] = useState(currentScope);
  const [snapshot, setSnapshot] = useState(null);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const revision = useRef(0);

  useEffect(() => {
    const checkScope = () => setScope(currentScope());
    window.addEventListener("c767-auth-changed", checkScope);
    window.addEventListener("storage", checkScope);
    return () => {
      window.removeEventListener("c767-auth-changed", checkScope);
      window.removeEventListener("storage", checkScope);
    };
  }, []);

  useEffect(() => {
    if (!scope || !enabled) return undefined;
    let active = true;
    const loadingRevision = revision.current;
    loadReadyMadeRosterDraft(scope).then(({ draft, persistent }) => {
      if (!active || loadingRevision !== revision.current) return;
      setStorageAvailable(persistent);
      setSnapshot({ scope, draft, dirty: false });
    });
    return () => { active = false; };
  }, [scope, enabled]);

  useEffect(() => {
    if (!snapshot?.dirty) return undefined;
    let active = true;
    saveReadyMadeRosterDraft(snapshot.scope, snapshot.draft).then((persistent) => {
      if (!active) return;
      setStorageAvailable(persistent);
      setSnapshot((current) => current === snapshot ? { ...current, dirty: false } : current);
    });
    return () => { active = false; };
  }, [snapshot]);

  const ready = Boolean(scope) && snapshot?.scope === scope;
  const update = (field, value) => setSnapshot((current) => {
    if (!scope || current?.scope !== scope) return current;
    const next = typeof value === "function" ? value(current.draft[field]) : value;
    return { scope, draft: { ...current.draft, [field]: next }, dirty: true };
  });
  const clear = () => {
    if (!scope) return;
    revision.current += 1;
    setSnapshot({ scope, draft: emptyRosterDraft, dirty: false });
    saveReadyMadeRosterDraft(scope, emptyRosterDraft);
  };

  return {
    ...(ready ? snapshot.draft : emptyRosterDraft),
    ready: !enabled || ready,
    saving: Boolean(ready && snapshot.dirty),
    storageAvailable,
    setRoster: (value) => update("roster", value),
    setExtras: (value) => update("extras", value),
    setEntry: (value) => update("entry", value),
    clear,
  };
}
