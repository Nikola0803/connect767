const SITE_ORIGIN = "https://connect767.com";
const PENDING_CHECKOUT_KEY = "c767_pending_checkout_return";
const PENDING_MEMBER_KEY = "c767_pending_member_return";
export const FOLLOWING_FEED_RETURN = "/community?view=following";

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
  const path = safeAuthReturnPath(value);
  return ["/checkout", "/uniforms", "/design-studio"].includes(path.split(/[?#]/)[0])
    || /^\/shop\/[\w-]+#product-reviews$/.test(path);
}

export function safeMemberReturnPath(value) {
  const path = safeAuthReturnPath(value);
  const pathname = decodeURIComponent(path.split(/[?#]/)[0]);
  return path === FOLLOWING_FEED_RETURN || /^\/listings\/(?!submit(?:\/|$))[^/]+\/?$/i.test(pathname) ? path : "";
}

function rememberPendingReturn(key, path) {
  if (!path) return;
  try {
    localStorage.setItem(key, JSON.stringify({ path, expiresAt: Date.now() + 24 * 60 * 60 * 1000 }));
  } catch {
    // The explicit return link still works without storage.
  }
}

function pendingReturn(key) {
  try {
    const pending = JSON.parse(localStorage.getItem(key) || "null");
    return pending?.expiresAt > Date.now() ? safeAuthReturnPath(pending.path) : "";
  } catch {
    return "";
  }
}

function clearPendingReturn(key) {
  try { localStorage.removeItem(key); } catch { /* Storage is optional. */ }
}

export function rememberPendingCheckout(value) {
  if (isBuyerReturn(value)) rememberPendingReturn(PENDING_CHECKOUT_KEY, safeAuthReturnPath(value));
}

export function pendingCheckoutReturn() {
  const path = pendingReturn(PENDING_CHECKOUT_KEY);
  return isBuyerReturn(path) ? path : "";
}

export function clearPendingCheckout() {
  clearPendingReturn(PENDING_CHECKOUT_KEY);
}

export function rememberPendingMember(value) {
  rememberPendingReturn(PENDING_MEMBER_KEY, safeMemberReturnPath(value));
}

export function pendingMemberReturn() {
  return safeMemberReturnPath(pendingReturn(PENDING_MEMBER_KEY));
}

export function clearPendingMember() {
  clearPendingReturn(PENDING_MEMBER_KEY);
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

export function authRedirectHref(mode, returnPath, { buyer = false, member = false } = {}) {
  const path = member ? safeMemberReturnPath(returnPath) : safeAuthReturnPath(returnPath);
  const buyerMode = (buyer && isBuyerReturn(path)) || isShopCheckoutReturn(path);
  const registration = member ? "/auth/register/member" : buyerMode ? "/auth/register/buyer" : "/auth/register";
  const route = mode === "register" ? registration : "/auth/login";
  const search = new URLSearchParams();
  if (path) search.set("redirect", path);
  if (buyerMode && !isShopCheckoutReturn(path)) search.set("buyer", "1");
  if (member) search.set("member", "1");
  const query = search.toString();
  return route + (query ? "?" + query : "");
}
