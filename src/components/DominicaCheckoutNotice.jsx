import { dominicaCheckoutOptions } from "../lib/dominicaCheckout";

export default function DominicaCheckoutNotice({ items, className = "" }) {
  const { payInPerson, pickup } = dominicaCheckoutOptions(items);
  if (!payInPerson) return null;

  return (
    <p role="note" className={`flex items-start gap-2 rounded-xl border border-primary-200 bg-primary-50 px-3 py-2.5 text-xs leading-relaxed text-primary-900 ${className}`}>
      <i className="ri-map-pin-line mt-0.5 shrink-0" aria-hidden="true" />
      <span>
        <strong>Ordering in Dominica?</strong>{" "}
        {pickup ? "Local pickup and pay-in-person may be available." : "Pay-in-person may be available."}{" "}
        Check your options after selecting your country at checkout.
      </span>
    </p>
  );
}
