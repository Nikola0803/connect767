const SITE_ORIGIN = "https://connect767.com";
const PENDING_CHECKOUT_KEY = "c767_pending_checkout_return";

export function safeAuthReturnPath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(value)) return "";
  try {
    const url = new URL(value, SITE_ORIGIN);
    const pathname = decodeURIComponent(url.pathname);
    if (url.origin !== SITE_ORIGIN || pathname.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(pathname) || /^\/auth(?:\/|$)/i.test(pathname)) return "";
    return url.pathname + url.search + url.hash;
  } catch {
    return "";
  }
}

export function isShopCheckoutReturn(value) {
  return safeAuthReturnPath(value).split(/[?#]/)[0] === "/checkout";
}

export function isBuyerReturn(value) {
  return ["/checkout", "/uniforms"].includes(safeAuthReturnPath(value).split(/[?#]/)[0]);
}

export function rememberPendingCheckout(value) {
  const path = safeAuthReturnPath(value);
  if (!isBuyerReturn(path)) return;
  try {
    localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ path, expiresAt: Date.now() + 24 * 60 * 60 * 1000 }));
  } catch {
    // The explicit return link still works without storage.
  }
}

export function pendingCheckoutReturn() {
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_CHECKOUT_KEY) || "null");
    return pending?.expiresAt > Date.now() && isBuyerReturn(pending.path) ? safeAuthReturnPath(pending.path) : "";
  } catch {
    return "";
  }
}

export function clearPendingCheckout() {
  try { localStorage.removeItem(PENDING_CHECKOUT_KEY); } catch { /* Storage is optional. */ }
}

export function returnPathFor(location, overrides = {}) {
  const safePathname = safeAuthReturnPath(location?.pathname) || "/";
  const params = new URLSearchParams(String(location?.search || "").replace(/^\?/, ""));
  Object.entries(overrides).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") params.delete(key);
    else params.set(key, String(value));
  });
  const query = params.toString();
  const hash = String(location?.hash || "");
  return `${safePathname}${query ? `?${query}` : ""}${hash.startsWith("#") ? hash : ""}`;
}

export function authRedirectHref(mode, returnPath, { buyer = false } = {}) {
  const path = safeAuthReturnPath(returnPath);
  const buyerMode = (buyer && isBuyerReturn(path)) || isShopCheckoutReturn(path);
  const route = mode === "register" ? (buyerMode ? "/auth/register/buyer" : "/auth/register") : "/auth/login";
  const search = new URLSearchParams();
  if (path) search.set("redirect", path);
  if (buyerMode && !isShopCheckoutReturn(path)) search.set("buyer", "1");
  const query = search.toString();
  return route + (query ? "?" + query : "");
}
