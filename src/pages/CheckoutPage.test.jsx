import { describe, expect, it } from "vitest";
import { buildReadyMadeQuoteData, cartAllowsQuoteRequest } from "./CheckoutPage";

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

describe("buildReadyMadeQuoteData", () => {
  it("builds the ready-made print and email quote from checkout totals", () => {
    const data = buildReadyMadeQuoteData({
      items: [{ key: "soccer-kit", title: "Predesign Soccer Kit", readyMade: true, uniformCategory: "soccer", qty: 22, price: 30 }],
      extras: { fitType: "Men", poloCollar: true, mixedSleeves: true, embroideredLogo: true },
      extrasStatus: {
        kitQuantity: 22, supporterQuantity: 2, supporterTotal: 30, extraSocks: 1, extraSocksTotal: 5,
        poloCollarTotal: 44, longSleeveQuantity: 3, longSleeveTotal: 6, embroideryTotal: 33, insideCollarTotal: 0,
      },
      roster: [{ name: "Team", quantity: 22 }],
      artwork: [{ id: "logo" }],
      shipping: { firstName: "Avery", lastName: "Miller", company: "Riverside FC", phone: "7675550100", address1: "10 Stadium Road", city: "Roseau", state: "Saint George", postcode: "00109", country: "DM" },
      email: "coach@example.com",
      orderContact: {},
      useDifferentOrderContact: false,
      additionalDetails: "Tournament deadline",
      discount: 20,
      totals: { subtotal: 758, tax: 0, shipping: 600, shippingLabel: "Caribbean Shipping", designerFee: 0, total: 1358 },
      quoteReference: "C767-RM-20261203-SOCCER",
    });

    expect(data).toMatchObject({
      sourceLabel: "Ready-Made Uniform Checkout",
      templateName: "Predesign Soccer Kit",
      sportLabel: "Soccer",
      fitType: "Men",
      unitCount: 22,
      supporterCount: 2,
      artworkCount: 1,
      contact: { name: "Avery Miller", email: "coach@example.com", club: "Riverside FC", notes: "Tournament deadline" },
      totals: { total: 1358 },
    });
    expect(data.lineItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Predesign Soccer Kit", quantity: 22, total: 660 }),
      expect.objectContaining({ label: "Supporter Jerseys", quantity: 2, total: 30 }),
      expect.objectContaining({ label: "Coupon / Discount", total: -20 }),
    ]));
  });
});
