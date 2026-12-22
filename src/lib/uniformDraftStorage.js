import { getStoredToken, getStoredUser } from "./apiClient";

const prefix = "c767:uniform:v2:";
const guest = "guest";
const handoff = prefix + "return";

export function uniformDraftScope() {
  const token = getStoredToken();
  if (!token) return guest;
  const user = getStoredUser();
  if (user?.id) return "account:" + user.id;
  if (token.startsWith("local-dev-token.") && user?.email) return "demo:" + user.email;
  // Do not read a guest draft while waiting for a missing account identity.
  return "";
}

export function subscribeUniformScope(changed) {
  const events = ["c767-auth-changed", "storage", "pageshow"];
  events.forEach((name) => window.addEventListener(name, changed));
  return () => events.forEach((name) => window.removeEventListener(name, changed));
}

// Old, unscoped local drafts have no owner proof. Leave them untouched and
// never restore them, even for the first account to sign in after updating.
export function uniformDraftStorage(scope = uniformDraftScope()) {
  const key = name => prefix + scope + ":" + name;
  const store = name => {
    if (!scope) throw new Error("Waiting for an account identity.");
    return scope === guest || name.startsWith("delivery:") ? sessionStorage : localStorage;
  };
  return {
    getItem: name => store(name).getItem(key(name)),
    setItem: (name, value) => store(name).setItem(key(name), value),
    removeItem: name => store(name).removeItem(key(name)),
  };
}

export function rememberUniformReturn(event) {
  if (uniformDraftScope() !== guest) return;
  const href = event.target.closest("a")?.href;
  if (!href) return;
  const url = new URL(href);
  if (url.origin !== location.origin || !url.pathname.startsWith("/auth/")) return;
  try { sessionStorage.setItem(handoff, url.searchParams.get("redirect") || ""); }
  catch { /* The guest can still sign in without device storage. */ }
}

// Only an explicit return from this tab's studio can transfer guest work.
// A new account must never silently adopt another account's local drafts.
export function finishUniformReturn(destination) {
  const scope = uniformDraftScope();
  if (!scope || scope === guest) return;
  try {
    const transfer = destination && destination === sessionStorage.getItem(handoff);
    sessionStorage.removeItem(handoff);
    const account = uniformDraftStorage(scope);
    const start = prefix + guest + ":";
    for (const key of Object.keys(sessionStorage).filter(key => key.startsWith(start))) {
      const name = key.slice(start.length);
      if (transfer && !account.getItem(name)) account.setItem(name, sessionStorage.getItem(key));
      sessionStorage.removeItem(key);
    }
  } catch { /* Private browsing or quota limits should not prevent login. */ }
}
