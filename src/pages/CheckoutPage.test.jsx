import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useCart } from "../hooks/useCart";
import CheckoutPage, { buildReadyMadeQuoteData, cartAllowsQuoteRequest } from "./CheckoutPage";

vi.mock("../hooks/useCart", () => ({ useCart: vi.fn() }));
vi.mock("../hooks/useReadyMadeArtwork", () => ({
  default: () => ({ files: [], setFiles: () => {}, ready: true, storageError: "" }),
}));
vi.mock("../data/repository", async (importOriginal) => ({
  ...await importOriginal(),
  getCheckoutConfig: async () => ({ stripeEnabled: false }),
}));

const restoredItems = [{ key: "soccer-kit", title: "Soccer Kit", readyMade: true, uniformCategory: "soccer", qty: 22, price: 30 }];

function renderRestoredCheckout(savedRoster) {
  useCart.mockImplementation(() => {
    const [readyMadeRoster, setReadyMadeRoster] = useState(savedRoster);
    const [readyMadeExtras, setReadyMadeExtras] = useState({ fitType: "Men", socksQuantity: 22 });
    return { items: restoredItems, readyMadeRoster, setReadyMadeRoster, readyMadeExtras, setReadyMadeExtras };
  });
  return render(<MemoryRouter initialEntries={["/checkout?step=review"]}><CheckoutPage /></MemoryRouter>);
}

describe("ready-made review restoration", () => {
  it("returns an incomplete roster to its first missing field and waits for Continue", async () => {
    renderRestoredCheckout([]);
    const name = await screen.findByRole("textbox", { name: "Player or team name" });
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(name, { target: { value: "Paul" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Quantity" }), { target: { value: "22" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Player" }));
    expect(name).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue to Review & Checkout" }));
    expect(await screen.findByText("Team Roster Confirmed")).toBeInTheDocument();
  });

  it("preserves the restored review step for a complete roster", async () => {
    renderRestoredCheckout([{ id: "team", productKey: "soccer-kit", name: "Paul", quantity: 22, shirtSize: "M", bottomSize: "L" }]);
    expect(await screen.findByText("Team Roster Confirmed")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Player or team name" })).not.toBeInTheDocument();
  });
});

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
      totals: { subtotal: 758, tax: 0, shipping: 600, shippingLabel: "Caribbean Shipping", total: 1358 },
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
