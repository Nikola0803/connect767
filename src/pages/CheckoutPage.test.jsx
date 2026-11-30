import { describe, expect, it } from "vitest";
import { cartAllowsQuoteRequest } from "./CheckoutPage";

describe("cartAllowsQuoteRequest", () => {
  it("allows quote requests for pre-designed uniform carts", () => {
    expect(cartAllowsQuoteRequest([
      { key: "football-kit", readyMade: true },
      { key: "basketball-kit", readyMade: true },
    ])).toBe(true);
  });

  it("does not apply quote requests to regular shop products", () => {
    expect(cartAllowsQuoteRequest([{ key: "t-shirt", readyMade: false }])).toBe(false);
  });

  it("does not include regular shop products in mixed-cart quote requests", () => {
    expect(cartAllowsQuoteRequest([
      { key: "football-kit", readyMade: true },
      { key: "t-shirt", readyMade: false },
    ])).toBe(false);
  });
});
