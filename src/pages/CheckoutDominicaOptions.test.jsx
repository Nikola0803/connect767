import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCartLocalDominicaOrder, validateCartCoupon } from "../data/repository";
import { useCart } from "../hooks/useCart";
import CheckoutPage from "./CheckoutPage";
import CheckoutThankYouPage from "./CheckoutThankYouPage";

vi.mock("../hooks/useCart", () => ({ useCart: vi.fn() }));
vi.mock("../hooks/useAuth", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock("../lib/config", async (importOriginal) => ({ ...await importOriginal(), isLiveApi: true }));
vi.mock("../data/repository", async (importOriginal) => ({
  ...await importOriginal(),
  getCheckoutConfig: async () => ({ stripeEnabled: false, paypalEnabled: false }),
  createCartLocalDominicaOrder: vi.fn(),
  validateCartCoupon: vi.fn(),
}));

const tee = { key: "tee", slug: "tee", title: "T-shirt", price: 25, qty: 1, storeAvailability: "both", needsShipping: true };

async function openGuestCheckout(items) {
  const clearCart = vi.fn();
  useCart.mockReturnValue({
    items, clearCart,
    readyMadeRoster: [], setReadyMadeRoster: vi.fn(),
    readyMadeExtras: {}, setReadyMadeExtras: vi.fn(),
  });
  render(
    <MemoryRouter initialEntries={["/checkout"]}>
      <Routes>
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/checkout/thank-you" element={<CheckoutThankYouPage />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Continue as Guest" }));
  return clearCart;
}

function chooseCountry(value) {
  fireEvent.change(screen.getByRole("combobox", { name: /country/i }), { target: { value } });
}

describe("Dominica pickup and payment", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.mocked(createCartLocalDominicaOrder).mockReset().mockResolvedValue({ orderId: 42, status: "on-hold" });
  });

  it("revalidates a per-item coupon when the basket changes, ignoring the previous response", async () => {
    const deferred = Promise.withResolvers();
    validateCartCoupon.mockReset().mockResolvedValueOnce({ code: "TEST", discount: 5 })
      .mockReturnValueOnce(deferred.promise).mockResolvedValueOnce({ code: "TEST", discount: 15 });
    const show = (qty) => {
      useCart.mockReturnValue({ items: [{ ...tee, qty }], readyMadeRoster: [], setReadyMadeRoster: vi.fn(),
        readyMadeExtras: {}, setReadyMadeExtras: vi.fn() });
      return <MemoryRouter initialEntries={["/checkout"]}><CheckoutPage /></MemoryRouter>;
    };
    const page = render(show(1));
    fireEvent.click(await screen.findByRole("button", { name: "Continue as Guest" }));
    fireEvent.change(screen.getByLabelText(/coupon \/ discount code/i), { target: { value: "TEST" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText(/-\$5\.00/)).toBeVisible();
    page.rerender(show(2));
    expect(screen.queryByText(/-\$5\.00/)).toBeNull();
    expect(screen.getByRole("button", { name: "Continue to payment" })).toBeDisabled();
    page.rerender(show(3));
    expect(await screen.findByText(/-\$15\.00/)).toBeVisible();
    deferred.resolve({ code: "TEST", discount: 10 });
    await waitFor(() => expect(screen.getByText(/-\$15\.00/)).toBeVisible());
    expect(validateCartCoupon).toHaveBeenCalledTimes(3);
  });

  it("keeps delivery selected until a Dominica customer explicitly chooses pickup and payment", async () => {
    const clearCart = await openGuestCheckout([tee]);
    expect(screen.getByRole("combobox", { name: /country/i })).toHaveValue("US");
    expect(screen.queryByRole("radio", { name: "Local pickup in Dominica" })).not.toBeInTheDocument();

    chooseCountry("DM");
    expect(screen.getByRole("radio", { name: "Delivery" })).toBeChecked();
    expect(screen.queryByRole("button", { name: "Reserve order and pay in person" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue to payment" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Local pickup in Dominica" }));
    expect(screen.queryByRole("button", { name: "Continue to payment" })).not.toBeInTheDocument();
    expect(createCartLocalDominicaOrder).not.toHaveBeenCalled();

    for (const [name, value] of [["First name", "Avery"], ["Last name", "Miller"], ["Street address", "10 Stadium Road"], ["City", "Roseau"], ["Email", "avery@example.com"]]) {
      fireEvent.change(screen.getByRole("textbox", { name: new RegExp(`^${name}`, "i") }), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Reserve order and pay in person" }));
    expect(await screen.findByRole("heading", { name: "Order reserved" })).toBeInTheDocument();
    expect(screen.getByText(/awaiting local payment/i)).toBeInTheDocument();
    expect(createCartLocalDominicaOrder).toHaveBeenCalledExactlyOnceWith([tee], "avery@example.com", expect.objectContaining({ country: "DM" }), expect.any(Object));
    expect(clearCart).toHaveBeenCalledOnce();
  });

  it("excludes a mixed cart with a US-only item and retains online payment", async () => {
    await openGuestCheckout([tee, { ...tee, key: "us-tee", slug: "us-tee", storeAvailability: "united_states" }]);
    chooseCountry("DM");
    expect(screen.getByText(/includes an item unavailable for Dominica/i)).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Local pickup in Dominica" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue to payment" })).toBeInTheDocument();
  });

  it("resets the pickup option when the customer changes countries", async () => {
    await openGuestCheckout([tee]);
    chooseCountry("DM");
    fireEvent.click(screen.getByRole("radio", { name: "Local pickup in Dominica" }));
    chooseCountry("US");
    expect(screen.queryByRole("button", { name: "Reserve order and pay in person" })).not.toBeInTheDocument();
    chooseCountry("DM");
    expect(screen.getByRole("radio", { name: "Delivery" })).toBeChecked();
    expect(createCartLocalDominicaOrder).not.toHaveBeenCalled();
  });

  it("allows a Dominica digital purchase to pay in person without choosing pickup", async () => {
    await openGuestCheckout([{ ...tee, needsShipping: false }]);
    chooseCountry("DM");
    expect(screen.queryByRole("radio", { name: "Local pickup in Dominica" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Reserve order and pay in person" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "Continue to payment" })).toBeInTheDocument();
  });
});
