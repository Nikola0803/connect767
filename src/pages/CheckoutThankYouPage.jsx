import { useLocation } from "react-router-dom";
import { checkoutReceipt } from "../lib/checkoutReceipt";
import Button from "../components/ui/Button";

export default function CheckoutThankYouPage() {
  const receipt = checkoutReceipt(useLocation());
  if (!receipt) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center px-4 py-20">
        <div className="text-center max-w-lg">
          <h1 className="font-heading text-2xl md:text-3xl mb-3">Check your order status</h1>
          <p className="text-sm text-foreground-600 mb-6">We can’t confirm an order from this link. If you just checked out, check your email or order history before placing another order.</p>
          <div className="flex flex-wrap gap-3 justify-center">
            <Button to="/dashboard">Dashboard</Button>
            <Button to="/help" variant="outline">Get help</Button>
          </div>
        </div>
      </div>
    );
  }
  const { id: orderId, kind } = receipt;
  const localPayment = kind === "local-dominica";
  const quoteRequest = kind === "quote";

  return (
    <div className="pt-16 md:pt-20 min-h-[70vh] flex items-center justify-center px-4 py-14">
      <div className="text-center max-w-lg">
        <div className="w-14 h-14 mx-auto flex items-center justify-center rounded-full bg-primary-100 text-primary-600 mb-5">
          <i className="ri-check-line text-2xl" />
        </div>
        <h1 className="font-heading text-2xl md:text-3xl font-light text-foreground-950 mb-3">
          {quoteRequest ? "Quote requested" : localPayment ? "Order reserved" : "Order confirmed"}
        </h1>
        <p className="text-sm text-foreground-600 mb-2">
          {quoteRequest ? "Thanks for your request" : "Thanks for your order"}{orderId ? ` — #${orderId}` : ""}. {quoteRequest
            ? "Your order details were sent to the Connect767 team for review."
            : localPayment
            ? "Your order is awaiting local payment in Dominica."
            : "Your payment was confirmed."}
        </p>
        <p className="text-sm text-foreground-600 mb-8">
          {quoteRequest
            ? "We will contact you with the formal quote. Payment and production have not started."
            : localPayment
            ? "The Connect767 team will email you with the local payment location and instructions before production begins."
            : "Keep your order number for your records."}
        </p>
        <Button to="/shop" variant="primary">
          Keep shopping
        </Button>
      </div>
    </div>
  );
}
