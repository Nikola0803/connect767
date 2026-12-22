import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { showCheckoutReceipt } from "../../lib/checkoutReceipt";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { confirmUniformPayment } from "../../data/repository";
import Button from "../ui/Button";

let stripePromise = null;
let stripeKey = "";

function stripeFor(key) {
  if (!stripePromise || stripeKey !== key) {
    stripeKey = key;
    stripePromise = loadStripe(key);
  }
  return stripePromise;
}

function UniformCardPaymentForm({ session, onError, termsAccepted }) {
  const navigate = useNavigate();
  const stripe = useStripe();
  const elements = useElements();
  const [paying, setPaying] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!stripe || !elements || !termsAccepted) return;
    setPaying(true);
    onError(null);
    const result = await stripe.confirmPayment({ elements, redirect: "if_required" });
    if (result.error) {
      onError(result.error.message || "Card payment could not be completed.");
      setPaying(false);
      return;
    }
    try {
      const confirmed = await confirmUniformPayment(session.orderId, session.accessToken);
      if (confirmed.status === "paid") showCheckoutReceipt(navigate, confirmed, "paid", session.orderId);
      else onError("Payment is processing. Check your email for confirmation shortly.");
    } catch (error) {
      onError(error.message || "Payment was submitted, but confirmation is still pending.");
    } finally {
      setPaying(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <PaymentElement />
      <Button type="submit" variant="primary" className="w-full" disabled={!stripe || paying || !termsAccepted} icon="ri-lock-line">
        {paying ? "Processing…" : `Pay $${session.total.toFixed(2)} securely`}
      </Button>
    </form>
  );
}

export default function UniformStripePayment({ publishableKey, session, onError, termsAccepted }) {
  return (
    <Elements stripe={stripeFor(publishableKey)} options={{ clientSecret: session.clientSecret }}>
      <UniformCardPaymentForm session={session} onError={onError} termsAccepted={termsAccepted} />
    </Elements>
  );
}
