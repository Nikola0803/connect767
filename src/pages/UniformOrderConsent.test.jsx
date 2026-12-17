import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReviewOrderTool } from "./UniformStudioPage";
import { UNIFORM_ORDER_TERMS_VERSION } from "../components/uniform-studio/UniformOrderAgreement";
import { setStoredToken, setStoredUser } from "../lib/apiClient";

const mocks = vi.hoisted(() => ({
  intent: vi.fn(), paypal: vi.fn(), capture: vi.fn(), local: vi.fn(), quote: vi.fn(), emailQuote: vi.fn(),
  confirm: vi.fn(), error: vi.fn(),
}));
vi.mock("../lib/config", async (original) => ({ ...(await original()), isLiveApi: true }));
vi.mock("../data/repository", async (original) => ({
  ...(await original()),
  getCheckoutConfig: async () => ({ stripeEnabled: true, stripePublishableKey: "pk_test_fixture", paypalEnabled: true, paypalClientId: "test" }),
  quoteUniformCheckout: mocks.quote,
  emailUniformQuoteCopy: mocks.emailQuote,
  createUniformPaymentIntent: mocks.intent,
  createUniformPaypalOrder: mocks.paypal,
  captureUniformPaypalOrder: mocks.capture,
  createUniformLocalDominicaOrder: mocks.local,
}));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: () => Promise.resolve(null) }));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }) => children,
  PaymentElement: () => <div>Test card element</div>,
  useStripe: () => ({ confirmPayment: mocks.confirm }),
  useElements: () => ({}),
}));
vi.mock("../components/PaypalButton", () => ({
  default: ({ disabled, createOrder }) => <button disabled={disabled} onClick={createOrder}>PayPal test checkout</button>,
}));

const totals = { subtotal: 770, shipping: 60, tax: 0, total: 830 };
const baseShipping = { firstName: "Avery", lastName: "Miller", email: "test@example.com", phone: "7675550100", company: "", address1: "10 Stadium Road", address2: "", city: "Roseau", state: "Saint George", postcode: "", country: "DM", fulfillmentMethod: "shipping" };
const reviewPath = "/uniforms?sport=soccer&template=blank-canvas&step=review";
const renderOrder = ({ kitQuantity = 22, supporterJerseys = [] } = {}) => {
  function OrderFixture() {
    const [shipping, setShipping] = useState(baseShipping);
    return <ReviewOrderTool
      activeSport="soccer" collar="Crew" sleeve="Short" kitType="Full" logoApplication="Sublimated"
      layers={[]} roster={[{ name: "Team", quantity: kitQuantity, size: "M" }]}
      contact={{ name: "", email: "", phone: "", club: "" }} setContact={() => {}}
      shipping={shipping} setShipping={setShipping} orderPayload={{ roster: [], extraTeamShirts: [], insideCollarMessage: false }}
      capturePreview={async () => ""} unitPrice={35} fanJerseyAdded={supporterJerseys.length > 0} supporterJerseys={supporterJerseys}
      onRequestQuote={() => {}} onEditStep={() => {}} returnPath={reviewPath} savedOrderDesigns={[]}
    />;
  }
  return render(<MemoryRouter><OrderFixture /></MemoryRouter>);
};

describe("custom uniform payment consent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setStoredUser({ email: "test@example.com", profilePhoto: "/avatar.png", profilePhotoFallback: "/fallback.png" });
    setStoredToken("test-uniform-order-account");
    window.print = vi.fn();
    mocks.quote.mockResolvedValue(totals);
    mocks.intent.mockResolvedValue({ ...totals, clientSecret: "test", orderId: 99, accessToken: "test" });
    mocks.paypal.mockResolvedValue({ orderId: 99, paypalOrderId: "test" });
    mocks.confirm.mockResolvedValue({ error: { message: "Fixture: no real card payment" } });
    mocks.emailQuote.mockResolvedValue({ sent: true, attachmentName: "Connect767-Official-Quote-C767-DRAFT.pdf", message: "Official quote emailed to Connect767 Support with the PDF attached." });
  });
  afterEach(() => {
    setStoredToken(null);
    setStoredUser(null);
  });
  const calculate = async () => {
    expect(screen.queryByRole("button", { name: /Calculate tax, shipping/ })).not.toBeInTheDocument();
    await screen.findByRole("button", { name: "Pay $830.00 by card" });
    expect(screen.getByText("Tax, shipping and the final total are up to date.")).toBeVisible();
  };
  const consent = () => screen.getByRole("checkbox", { name: /I agree to the Terms & Conditions/ });

  it("previews guest totals and requires an account before custom order checkout", async () => {
    setStoredToken(null);
    renderOrder();
    expect(screen.getByText("Account required to place your order")).toBeVisible();
    for (const [mode, label] of [["login", "Sign In"], ["register", "Create Account"]]) {
      const route = mode === "register" ? "/auth/register/buyer" : "/auth/login";
      expect(screen.getByRole("link", { name: label })).toHaveAttribute("href", `${route}?redirect=${encodeURIComponent(reviewPath)}&buyer=1`);
    }
    expect(await screen.findByText("Tax, shipping and the final total are up to date.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /pay .* by card|paypal test checkout|place order|generate official quote/i })).not.toBeInTheDocument();
    expect(mocks.intent).not.toHaveBeenCalled();
    expect(mocks.paypal).not.toHaveBeenCalled();
    expect(mocks.local).not.toHaveBeenCalled();

    act(() => setStoredToken("test-uniform-order-account"));
    expect(screen.queryByText("Account required to place your order")).not.toBeInTheDocument();
    fireEvent.click(consent());
    fireEvent.click(screen.getByRole("button", { name: "Pay $830.00 by card" }));
    expect(await screen.findByRole("button", { name: "Pay $830.00 securely" }, { timeout: 5_000 })).toBeEnabled();

    act(() => setStoredToken(null));
    expect(screen.queryByRole("button", { name: "Pay $830.00 securely" })).not.toBeInTheDocument();
    expect(screen.getByText("Account required to place your order")).toBeVisible();
    act(() => setStoredToken("second-uniform-order-account"));
    expect(consent()).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Pay $830.00 by card" })).toBeDisabled();
  });

  it("requires an explicit agreement for card, PayPal and local orders", async () => {
    renderOrder();
    await calculate();
    expect(consent()).not.toBeChecked();
    expect(consent()).toBeRequired();
    expect(screen.getByRole("link", { name: "Terms & Conditions" })).toHaveAttribute("href", "/terms#custom-uniforms");
    const card = screen.getByRole("button", { name: "Pay $830.00 by card" });
    const paypal = screen.getByRole("button", { name: "PayPal test checkout" });
    const local = screen.getByRole("button", { name: "Place order — pay locally in Dominica" });
    for (const button of [card, paypal, local]) { expect(button).toBeDisabled(); fireEvent.click(button); }
    expect(mocks.intent).not.toHaveBeenCalled();
    expect(mocks.paypal).not.toHaveBeenCalled();
    expect(mocks.local).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Request a quote instead" })).not.toBeInTheDocument();
    fireEvent.click(consent());
    for (const button of [card, paypal, local]) expect(button).toBeEnabled();
    fireEvent.click(paypal);
    await waitFor(() => expect(mocks.paypal).toHaveBeenCalled());
    expect(mocks.paypal.mock.calls[0][0]).toMatchObject({ customOrderTermsAccepted: true, customOrderTermsVersion: UNIFORM_ORDER_TERMS_VERSION });
    fireEvent.click(consent());
    for (const button of [card, paypal, local]) expect(button).toBeDisabled();
  });

  it("also disables the final embedded Stripe confirmation when consent is withdrawn", async () => {
    renderOrder();
    await calculate();
    fireEvent.click(consent());
    fireEvent.click(screen.getByRole("button", { name: "Pay $830.00 by card" }));
    const pay = await screen.findByRole(
      "button",
      { name: "Pay $830.00 securely" },
      { timeout: 5_000 },
    );
    expect(mocks.intent.mock.calls[0][0]).toMatchObject({ customOrderTermsAccepted: true, customOrderTermsVersion: UNIFORM_ORDER_TERMS_VERSION });
    expect(pay).toBeEnabled();
    fireEvent.click(consent());
    expect(pay).toBeDisabled();
    fireEvent.submit(pay.closest("form"));
    expect(mocks.confirm).not.toHaveBeenCalled();
    fireEvent.click(consent());
    fireEvent.submit(pay.closest("form"));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
  });

  it("previews and prints a branded customer quote", async () => {
    renderOrder();
    await calculate();

    const checkoutTitle = document.title;
    fireEvent.click(screen.getByRole("button", { name: "Generate Official Quote" }));
    const dialog = screen.getByRole("dialog", { name: "Uniform Quote" });
    expect(dialog).toBeVisible();
    expect(dialog.parentElement).toBe(document.body);
    expect(screen.getByAltText("Connect767")).toHaveAttribute("src", "/connect767-ai-logo-transparent.png");
    expect(dialog).toHaveTextContent("support@connect767.com");
    expect(dialog).toHaveTextContent("862-253-2076");
    expect(dialog).toHaveTextContent("Avery Miller");
    expect(dialog).toHaveTextContent("10 Stadium Road");
    expect(dialog).toHaveTextContent("Soccer full kits (Shirt, Shorts & Socks)");
    expect(dialog).toHaveTextContent("$830.00");
    expect(dialog).not.toHaveTextContent(/design fee/i);

    fireEvent.click(screen.getByRole("button", { name: "Email Official Quote" }));
    await waitFor(() => expect(mocks.emailQuote).toHaveBeenCalledOnce());
    expect(mocks.emailQuote.mock.calls[0][0]).toMatchObject({
      contact: { name: "Avery Miller", email: "test@example.com" },
      shipping: baseShipping,
      details: { sportLabel: "Soccer", unitCount: 22 },
      totals,
    });
    expect(await screen.findByText("Official quote emailed to Connect767 Support with the PDF attached.")).toBeVisible();

    const { quoteReference } = mocks.emailQuote.mock.calls[0][0];
    window.print.mockImplementationOnce(() => {
      expect(document.title).toMatch(/^Connect767-Official-Quote-\d{4}-\d{2}-\d{2}-C767-/);
      expect(document.title.endsWith(quoteReference)).toBe(true);
    });
    fireEvent.click(screen.getByRole("button", { name: "Print / Save PDF" }));
    expect(window.print).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Uniform Quote" })).not.toBeInTheDocument();
    expect(document.title).toBe(checkoutTitle);
  });

  it("shows the flat US$60 Dominica pickup-service charge", () => {
    renderOrder();
    const shippingButton = screen.getByRole("button", { name: "Ship Order" });
    const pickupButton = screen.getByRole("button", { name: "Local Pickup in Dominica" });
    expect(shippingButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("note")).toHaveTextContent("$650.00 shipping for 22–30 units");

    fireEvent.click(pickupButton);
    expect(pickupButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("note")).toHaveTextContent("US$60.00 service charge");
    expect(screen.getByRole("note")).toHaveTextContent("customs-clearance processing, brokerage services and scheduling the pickup location");
    expect(screen.getByRole("note")).toHaveTextContent("government customs duties, taxes or assessments required to release the items are charged separately to the customer");

    fireEvent.click(shippingButton);
    expect(shippingButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("note")).toHaveTextContent("$650.00 shipping for 22–30 units");
  });

  it.each([
    [30, 31, "$750.00 shipping for 31–50 units"],
    [50, 51, "$1,000.00 shipping for more than 50 units"],
  ])("counts one supporter jersey with %i kits toward the %i-unit shipping tier", async (kitQuantity, shippingUnits, expectedRate) => {
    const supporterJerseys = [{ size: "M", sleeve: "Short", quantity: 1 }];
    renderOrder({ kitQuantity, supporterJerseys });
    expect(screen.getByText(new RegExp(`${shippingUnits} total order units`))).toBeVisible();
    expect(screen.getByRole("note")).toHaveTextContent(expectedRate);
    await waitFor(() => expect(mocks.quote).toHaveBeenCalledOnce());
    expect(mocks.quote.mock.calls[0][0].designs[0]).toMatchObject({
      fanJerseyAdded: true,
      supporterJerseys,
    });
  });
});
