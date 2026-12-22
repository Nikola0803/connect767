import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { showCheckoutReceipt } from "../lib/checkoutReceipt";
import CheckoutThankYouPage from "./CheckoutThankYouPage";

function open(entry) {
  render(<MemoryRouter initialEntries={[entry]}><CheckoutThankYouPage /></MemoryRouter>);
}

function confirmed(kind) {
  const navigate = vi.fn();
  showCheckoutReceipt(navigate, { orderId: 123, status: kind === "paid" ? "paid" : "on-hold" }, kind, 123);
  const [url, { state }] = navigate.mock.calls[0];
  return { pathname: "/checkout/thank-you", search: url.slice(url.indexOf("?")), state };
}

describe("checkout completion messages", () => {
  it.each(["", "?order=123", "?order=123&payment=quote", "?order=123&payment=local-dominica"])("never infers success from a direct URL %s", (search) => {
    open("/checkout/thank-you" + search);
    expect(screen.getByRole("heading", { name: "Check your order status" })).toBeVisible();
    expect(screen.queryByText(/#123|confirmed|reserved|requested|on its way/i)).toBeNull();
  });
  it.each([["paid", "Order confirmed"], ["quote", "Quote requested"], ["local-dominica", "Order reserved"]])("shows acknowledged %s only", (kind, name) => {
    open(confirmed(kind));
    expect(screen.getByRole("heading", { name })).toBeVisible();
    expect(screen.getByText(/#123/)).toBeVisible();
    if (kind === "quote") expect(screen.getByText(/Payment and production have not started/i)).toBeVisible();
  });
  it.each([["pending", 123], ["failed", 123], ["paid", 124], ["paid", null], ["on-hold", 123]])("rejects %s for %s without navigating", (status, orderId) => {
    const navigate = vi.fn();
    expect(() => showCheckoutReceipt(navigate, { orderId, status }, "paid", 123)).toThrow();
    expect(navigate).not.toHaveBeenCalled();
  });
  it("rejects an altered order number", () => {
    open({ ...confirmed("paid"), search: "?order=999" });
    expect(screen.getByRole("heading", { name: "Check your order status" })).toBeVisible();
  });
  it("rejects an expired receipt", () => {
    const entry = confirmed("paid");
    const now = vi.spyOn(Date, "now").mockReturnValue(entry.state.receipt + 1);
    try {
      open(entry);
      expect(screen.getByRole("heading", { name: "Check your order status" })).toBeVisible();
    } finally { now.mockRestore(); }
  });
});
