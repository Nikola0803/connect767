const STORAGE_KEY = "c767_hosted_shop_checkout";
const SETTLED_CART_KEY = "c767_settled_hosted_carts";

export function hostedOrderReference(orderId, accessToken) {
  const id = Number(orderId);
  return Number.isSafeInteger(id) && id > 0 && /^[A-Za-z0-9_-]{16,128}$/.test(String(accessToken || ""))
    ? { orderId: id, accessToken }
    : null;
}

export function hostedCheckoutReturn(hash) {
  const params = new URLSearchParams(String(hash || "").replace(/^#/, ""));
  return hostedOrderReference(params.get("hosted-order"), params.get("token"));
}

export function sameHostedOrder(left, right) {
  return Boolean(left && right && left.orderId === right.orderId && left.accessToken === right.accessToken);
}

export function pendingHostedCheckout(scope) {
  try {
    const entry = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null");
    if (entry?.scope !== scope || !entry || !Array.isArray(entry.lines)) return null;
    return hostedOrderReference(entry.orderId, entry.accessToken) ? entry : null;
  } catch {
    return null;
  }
}

export function rememberHostedCheckout(reference, scope, items) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...reference,
      scope,
      lines: items.map(({ key, qty }) => ({ key, qty })),
    }));
  } catch {
    // The native WooCommerce return still verifies the order if storage is unavailable.
  }
}

export function forgetHostedCheckout(reference, scope) {
  if (!sameHostedOrder(reference, pendingHostedCheckout(scope))) return;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // The checkout remains payable in WooCommerce.
  }
}

export function settleHostedCart(reference, scope, removePurchasedItems) {
  const snapshot = pendingHostedCheckout(scope);
  if (!sameHostedOrder(reference, snapshot) || !snapshot.lines.length) return;

  let settledOrders = [];
  try {
    const savedOrders = JSON.parse(localStorage.getItem(SETTLED_CART_KEY) || "[]");
    if (Array.isArray(savedOrders)) settledOrders = savedOrders;
  } catch {
    // The same-tab saved attempt still allows settlement without shared storage.
  }
  if (settledOrders.includes(reference.orderId)) return;

  removePurchasedItems(snapshot.lines);
  try {
    localStorage.setItem(SETTLED_CART_KEY, JSON.stringify([...settledOrders.slice(-31), reference.orderId]));
  } catch {
    // The tab will still forget its completed attempt.
  }
}

export function safeHostedPaymentUrl(value) {
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return !url.username && !url.password && (url.protocol === "https:" || (local && url.protocol === "http:"))
      ? url.href
      : "";
  } catch {
    return "";
  }
}
