import { getStoredToken, getStoredUser } from "./apiClient";

// Keep only the most recent, server-acknowledged result in this page session.
// A copied URL, history state alone or a stale browser tab is not a receipt.
let current;
const viewer = () => getStoredToken() ? getStoredUser()?.id ?? "member" : "guest";

export function showCheckoutReceipt(navigate, result, kind, expectedId) {
  const id = String(result?.orderId);
  const paid = kind === "paid";
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))
    || (paid ? id !== String(expectedId) || result.status !== "paid"
      : !["quote", "local-dominica"].includes(kind) || result.status !== "on-hold")) {
    throw new Error("We couldn't verify this order. Check your order history or contact support before trying again.");
  }
  const search = `?order=${id}${paid ? "" : "&payment=" + kind}`;
  current = { id, kind, search, viewer: viewer(), expires: Date.now() + 15 * 60_000 };
  navigate("/checkout/thank-you" + search, { replace: true, state: { receipt: current.expires } });
}

export function checkoutReceipt({ search, state }) {
  return current && current.expires > Date.now() && state?.receipt === current.expires
    && current.viewer === viewer() && current.search === search ? current : null;
}
