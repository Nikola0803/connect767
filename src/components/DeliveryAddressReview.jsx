import Button from "./ui/Button";
import { deliveryAddressMapUrl, deliveryCountryName } from "../lib/deliveryAddress";

export default function DeliveryAddressReview({ address, complete, confirmed, onConfirm, disabled }) {
  const recipient = [address.firstName, address.lastName].filter(Boolean).join(" ");
  const locality = [address.city, [address.state, address.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");

  return (
    <section aria-labelledby="checkout-delivery-review-heading" className="mb-5 rounded-2xl border border-background-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="checkout-delivery-review-heading" className="font-heading text-xl font-medium text-foreground-950">Review delivery address</h2>
        <span role="status" className={`rounded-full px-2.5 py-1 text-xs font-semibold ${confirmed ? "bg-primary-100 text-primary-900" : "bg-accent-50 text-accent-900"}`}>
          {confirmed ? "Customer confirmed" : "Needs review"}
        </span>
      </div>
      {complete ? (
        <div className="mt-3 space-y-3 text-sm text-foreground-700 [overflow-wrap:anywhere]">
          <address className="not-italic leading-relaxed">
            <strong className="block text-foreground-950">{recipient}</strong>
            {[address.company, address.address1, address.address2, locality, deliveryCountryName(address.country)]
              .filter(Boolean).map((line, index) => <span key={index} className="block">{line}</span>)}
          </address>
          <dl className="space-y-1 text-sm">
            <div><dt className="inline font-semibold">Contact </dt><dd className="inline">{address.phone} · {address.email}</dd></div>
            {address.landmark && <div><dt className="inline font-semibold">Nearby landmark </dt><dd className="inline">{address.landmark}</dd></div>}
            {address.deliveryInstructions && <div><dt className="font-semibold">Delivery instructions</dt><dd className="whitespace-pre-wrap">{address.deliveryInstructions}</dd></div>}
          </dl>
          <div>
            <a href={deliveryAddressMapUrl(address)} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-primary-800 underline underline-offset-2">
              <i className="ri-map-pin-line" aria-hidden="true" /> Open in Google Maps
            </a>
            <p className="text-xs text-foreground-600">You can confirm your address even if it doesn’t appear on the map.</p>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-sm text-foreground-600">Complete your shipping and contact details to review the delivery address before payment.</p>
      )}
      {!confirmed && <Button type="button" variant="secondary" className="mt-4 min-h-11 w-full sm:w-auto" onClick={onConfirm} disabled={disabled}>Confirm delivery address</Button>}
    </section>
  );
}
