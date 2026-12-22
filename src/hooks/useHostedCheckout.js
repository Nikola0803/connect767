import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getHostedCheckoutStatus } from "../data/repository";
import { showCheckoutReceipt } from "../lib/checkoutReceipt";
import {
  forgetHostedCheckout,
  hostedCheckoutReturn,
  pendingHostedCheckout,
  rememberHostedCheckout,
  safeHostedPaymentUrl,
  sameHostedOrder,
  settleHostedCart,
} from "../lib/hostedCheckout";

export default function useHostedCheckout(scope, cartReady, removePurchasedItems) {
  const location = useLocation();
  const navigate = useNavigate();
  const [saved, setSaved] = useState(() => pendingHostedCheckout(scope));
  const [returned, setReturned] = useState(() => hostedCheckoutReturn(location.hash));
  const [revision, setRevision] = useState(0);
  const [verification, setVerification] = useState(null);
  const [notice, setNotice] = useState("");
  const handled = useRef(null);
  const pending = saved?.scope === scope ? saved : null;
  const attempt = returned || pending;
  const result = verification?.attempt === attempt ? verification : null;

  useEffect(() => {
    const reference = hostedCheckoutReturn(location.hash);
    if (!reference) return;
    setReturned((current) => sameHostedOrder(current, reference) ? current : reference);
    // Keep the capability in memory on the frontend after the native handoff.
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, preventScrollReset: true });
  }, [location.hash, location.pathname, location.search, navigate]);

  useEffect(() => {
    const restore = () => setSaved((current) => {
      const next = pendingHostedCheckout(scope);
      return sameHostedOrder(current, next) && current.scope === next.scope ? current : next;
    });
    restore();
    const resumePage = (event) => {
      if (!event.persisted) return;
      restore();
      setVerification(null);
      setRevision((current) => current + 1);
    };
    window.addEventListener("pageshow", resumePage);
    return () => window.removeEventListener("pageshow", resumePage);
  }, [scope]);

  useEffect(() => {
    if (!attempt) return undefined;
    const controller = new AbortController();
    const verify = async () => {
      try {
        const response = await getHostedCheckoutStatus(attempt, controller.signal);
        if (Number(response?.orderId) !== attempt.orderId || !["payable", "pending", "paid", "closed"].includes(response.status)) {
          throw new Error("Invalid hosted payment status.");
        }
        if (controller.signal.aborted) return;
        setVerification({ attempt, orderId: response.orderId, status: response.status, checkoutUrl: safeHostedPaymentUrl(response.checkoutUrl) });
      } catch {
        if (!controller.signal.aborted) setVerification({ attempt, status: "unavailable" });
      }
    };
    verify();
    return () => controller.abort();
  }, [attempt, revision]);

  useEffect(() => {
    if (!result || handled.current === attempt) return;
    const paid = result.status === "paid";
    if ((paid && !cartReady) || (!paid && result.status !== "closed")) return;
    let active = true;
    const finish = () => {
      if (!active || handled.current === attempt) return;
      handled.current = attempt;
      const matchesCart = sameHostedOrder(attempt, pendingHostedCheckout(scope));
      if (paid) settleHostedCart(attempt, scope, removePurchasedItems);
      if (matchesCart) forgetHostedCheckout(attempt, scope);
      if (paid) {
        showCheckoutReceipt(navigate, result, "paid", attempt.orderId);
        return;
      }
      setNotice(matchesCart ? "That payment is closed. Your items are still in the cart." : "That payment is closed.");
      setReturned(null);
      if (sameHostedOrder(attempt, pending)) setSaved(null);
    };
    // A duplicated tab can share the pending attempt and the same underlying cart.
    if (paid && navigator.locks) {
      navigator.locks.request("c767-hosted-cart", finish).catch(finish);
    } else {
      finish();
    }
    return () => { active = false; };
  }, [attempt, cartReady, navigate, pending, removePurchasedItems, result, scope]);

  return {
    attempt,
    status: result?.status || "checking",
    checkoutUrl: result?.checkoutUrl,
    notice,
    checkStatus: () => {
      setVerification(null);
      setRevision((current) => current + 1);
    },
    rememberResume: () => {
      if (!pendingHostedCheckout(scope)) rememberHostedCheckout(attempt, scope, []);
    },
    dismiss: returned && !sameHostedOrder(returned, pending) ? () => setReturned(null) : null,
  };
}
