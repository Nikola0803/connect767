import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import ReadyMadeCheckoutRoster, { readyMadeExtrasStatus, readyMadeRosterStatus } from "./ReadyMadeCheckoutRoster";

const rosterItem = { key: "uniform", title: "Team Uniform", readyMade: true, qty: 22 };
const player = { name: "Paul", shirtSize: "M", bottomSize: "M" };

function renderRoster({
  items = [rosterItem],
  savedRoster = [],
  savedExtras = { fitType: "Men" },
  validateOnMount = false,
} = {}) {
  const onContinue = vi.fn();
  function Harness() {
    const [roster, setRoster] = useState(savedRoster);
    const [extras, setExtras] = useState(savedExtras);
    return <ReadyMadeCheckoutRoster items={items} roster={roster} setRoster={setRoster} extras={extras} setExtras={setExtras} onContinue={onContinue} validateOnMount={validateOnMount} />;
  }
  render(<Harness />);
  return onContinue;
}

describe("ready-made roster field guidance", () => {
  it("rejects a decimal and an over-allocation without adding either row", () => {
    const onContinue = renderRoster({ savedRoster: [{ id: "first", ...player, productKey: "uniform", quantity: 21 }] });
    const name = screen.getByRole("textbox", { name: "Player or team name" });
    const quantity = screen.getByRole("spinbutton", { name: "Quantity" });
    fireEvent.change(name, { target: { value: "New team" } });
    for (const [value, hint] of [["1.9", /whole quantity/], ["3", /Only 1 left/]]) {
      fireEvent.change(quantity, { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Add Player" }));
      expect(quantity).toHaveAccessibleDescription(hint);
      expect(quantity).toHaveFocus();
      expect(screen.getByText("21 / 22")).toBeVisible();
      expect(name).toHaveValue("New team");
    }
    fireEvent.change(quantity, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Player" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue to Review & Checkout" }));
    expect(onContinue).toHaveBeenCalledOnce();
  });
  it("highlights and focuses Add Player when a complete row is still unsaved", () => {
    const onContinue = renderRoster();
    const name = screen.getByRole("textbox", { name: "Player or team name" });
    const add = screen.getByRole("button", { name: "Add Player" });
    const next = screen.getByRole("button", { name: "Continue to Review & Checkout" });
    fireEvent.change(name, { target: { value: "Paul" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Quantity" }), { target: { value: "22" } });
    fireEvent.click(next);
    expect(onContinue).not.toHaveBeenCalled();
    expect(add).toHaveAttribute("data-validation-highlight", "true");
    expect(add).toHaveFocus();
    expect(add).toHaveAccessibleDescription("Select Add Player to save this row before continuing.");
    expect(name).not.toHaveAttribute("aria-invalid");
    fireEvent.click(add);
    expect(screen.getByText("Paul")).toBeInTheDocument();
    expect(add).not.toHaveAttribute("data-validation-highlight");
    fireEvent.click(next);
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("highlights the missing name and quantity without requiring a jersey number", () => {
    renderRoster();
    const name = screen.getByRole("textbox", { name: "Player or team name" });
    const quantity = screen.getByRole("spinbutton", { name: "Quantity" });
    const number = screen.getByRole("textbox", { name: "Jersey number" });
    const add = screen.getByRole("button", { name: "Add Player" });
    fireEvent.change(quantity, { target: { value: "" } });
    fireEvent.click(add);
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(quantity).toHaveAttribute("aria-invalid", "true");
    expect(number).not.toHaveAttribute("aria-invalid");
    fireEvent.change(name, { target: { value: "Paul" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to Review & Checkout" }));
    expect(quantity).toHaveFocus();
    expect(name).not.toHaveAttribute("aria-invalid");
    expect(add).not.toHaveAttribute("data-validation-highlight");
  });

  it("sends a restored incomplete roster to the first missing field", () => {
    renderRoster({ validateOnMount: true });
    const name = screen.getByRole("textbox", { name: "Player or team name" });
    expect(name).toHaveFocus();
    expect(name).toHaveAccessibleDescription("Enter a player or team name.");
  });

  it("directs the user to the incomplete design when the current design is full", () => {
    renderRoster({
      items: [rosterItem, { ...rosterItem, key: "away", title: "Away Uniform" }],
      savedRoster: [{ id: "home-player", productKey: "uniform", ...player, quantity: 22 }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue to Review & Checkout" }));
    const design = screen.getByRole("combobox", { name: /^Design/ });
    expect(design).toHaveFocus();
    expect(design).toHaveAccessibleDescription("Choose a design that still needs players.");
    fireEvent.change(design, { target: { value: "away" } });
    expect(design).not.toHaveAttribute("aria-invalid");
  });

  it("highlights missing fit and inside-collar details after the roster is complete", () => {
    const onContinue = renderRoster({
      savedRoster: [{ id: "full", productKey: "uniform", ...player, quantity: 22 }],
      savedExtras: { insideCollarEnabled: true },
    });
    const next = screen.getByRole("button", { name: "Continue to Review & Checkout" });
    const fit = screen.getByRole("button", { name: "Men" });
    const collar = screen.getByRole("textbox", { name: "Inside-collar message" });
    fireEvent.click(next);
    expect(fit).toHaveFocus();
    expect(collar).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("textbox", { name: "Player or team name" })).not.toHaveAttribute("aria-invalid");
    fireEvent.click(fit);
    fireEvent.click(next);
    expect(collar).toHaveFocus();
    fireEvent.change(collar, { target: { value: "One Team" } });
    fireEvent.click(next);
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("keeps focus on the supporter size field after a size change", () => {
    renderRoster({
      savedExtras: { fitType: "Men", supporterEnabled: true, supporterJerseys: [{ size: "M", sleeve: "Short", quantity: 2 }] },
    });
    const size = screen.getByRole("combobox", { name: "Supporter jersey size 1" });
    size.focus();
    fireEvent.change(size, { target: { value: "L" } });
    expect(size).toHaveFocus();
    expect(size).toHaveValue("L");
    expect(screen.getByRole("combobox", { name: "Supporter jersey sleeve 1" })).toHaveValue("Short");
  });
});

describe("ready-made checkout roster", () => {
  const items = [
    { key: "home-kit", title: "Home Kit", readyMade: true, qty: 10 },
    { key: "cap", title: "Cap", readyMade: false, qty: 2 },
  ];

  it("requires roster quantities to match each ready-made cart line", () => {
    expect(readyMadeRosterStatus(items, [{ productKey: "home-kit", quantity: 9 }])).toMatchObject({
      valid: false,
      requirements: [{ key: "home-kit", required: 10, assigned: 9, valid: false }],
    });
  });

  it("combines roster rows and ignores ordinary shop products", () => {
    expect(readyMadeRosterStatus(items, [
      { productKey: "home-kit", ...player, quantity: 6 },
      { productKey: "home-kit", ...player, quantity: 4 },
      { productKey: "cap", quantity: 2 },
    ])).toMatchObject({ valid: true, requirements: [{ required: 10, assigned: 10, valid: true }] });
  });

  it("includes one sock per soccer uniform and charges only additional pairs", () => {
    const status = readyMadeExtrasStatus(items.map((item) => item.key === "home-kit" ? { ...item, uniformCategory: "soccer" } : item), { socksQuantity: 13 });
    expect(status).toMatchObject({ requiredSocks: 10, socksQuantity: 13, extraSocks: 3, extraSocksTotal: 15, socksValid: true });
  });

  it("ignores a previous sock quantity for a basketball-only order", () => {
    const status = readyMadeExtrasStatus(
      [{ readyMade: true, key: "basketball", uniformCategory: "basketball", qty: 10 }],
      { fitType: "Men", socksQuantity: 15 },
    );
    expect(status).toMatchObject({ requiredSocks: 0, socksQuantity: 0, extraSocks: 0, extraSocksTotal: 0, socksValid: true });
  });

  it("does not carry saved uniform add-ons into a cart without a ready-made uniform", () => {
    const status = readyMadeExtrasStatus(
      [{ key: "sports-bra", qty: 1, readyMade: false }],
      {
        supporterEnabled: true,
        supporterJerseys: [{ size: "M", quantity: 11 }],
        mixedSleeves: true,
      },
      [{ productKey: "old-uniform", sleeve: "Long", quantity: 4 }],
    );

    expect(status.supporterQuantity).toBe(0);
    expect(status.longSleeveQuantity).toBe(0);
    expect(status.supporterTotal).toBe(0);
    expect(status.productionTotal).toBe(0);
  });

  it("calculates supporter jerseys by size at fifteen dollars each", () => {
    const status = readyMadeExtrasStatus(items, { supporterEnabled: true, supporterJerseys: [{ size: "S", quantity: 4 }, { size: "XL", quantity: 2 }] });
    expect(status).toMatchObject({ supporterQuantity: 6, supporterTotal: 90 });
  });

  it("normalizes retired youth sizes to a supported adult size", () => {
    const status = readyMadeExtrasStatus(items, { supporterEnabled: true, supporterJerseys: [{ size: "Youth S", quantity: 2 }] });
    expect(status.supporterJerseys).toEqual([{ size: "M", sleeve: "Short", quantity: 2 }]);
  });

  it("calculates production extras from authoritative kit and roster quantities", () => {
    const status = readyMadeExtrasStatus(items, {
      poloCollar: true,
      mixedSleeves: true,
      embroideredLogo: true,
      insideCollarEnabled: true,
      insideCollarMessage: "ONE TEAM",
    }, [
      { productKey: "home-kit", sleeve: "Long", quantity: 4 },
      { productKey: "home-kit", sleeve: "Short", quantity: 6 },
    ]);
    expect(status).toMatchObject({
      kitQuantity: 10,
      longSleeveQuantity: 4,
      poloCollarTotal: 20,
      longSleeveTotal: 8,
      embroideryTotal: 15,
      insideCollarTotal: 10,
      productionTotal: 53,
      insideCollarValid: true,
    });
  });

  it("requires message text or artwork when inside-collar customization is selected", () => {
    expect(readyMadeExtrasStatus(items, { insideCollarEnabled: true }).insideCollarValid).toBe(false);
    expect(readyMadeExtrasStatus(items, { insideCollarEnabled: true, insideCollarAttachment: { src: "data:image/png;base64,AA==" } }).insideCollarValid).toBe(true);
  });

  it("applies supporter-jersey sleeve selection and long-sleeve pricing independently", () => {
    const status = readyMadeExtrasStatus(items, {
      supporterEnabled: true,
      supporterJerseys: [
        { size: "S", sleeve: "Long", quantity: 3 },
        { size: "L", sleeve: "Short", quantity: 2 },
      ],
    });
    expect(status).toMatchObject({
      supporterLongSleeveQuantity: 3,
      longSleeveQuantity: 3,
      longSleeveTotal: 6,
      supporterJerseys: [
        { size: "S", sleeve: "Long", quantity: 3 },
        { size: "L", sleeve: "Short", quantity: 2 },
      ],
    });
  });

  it("keeps short-sleeve supporter jerseys at the base supporter price", () => {
    const status = readyMadeExtrasStatus(items, {
      supporterEnabled: true,
      supporterJerseys: [{ size: "M", sleeve: "Short", quantity: 2 }],
    });
    expect(status).toMatchObject({ supporterQuantity: 2, supporterTotal: 30, supporterLongSleeveQuantity: 0, longSleeveTotal: 0 });
  });

  it("requires one of the supported ready-made fit types", () => {
    expect(readyMadeExtrasStatus(items, {}).fitValid).toBe(false);
    expect(readyMadeExtrasStatus(items, { fitType: "Men" }).fitValid).toBe(true);
    expect(readyMadeExtrasStatus(items, { fitType: "Regular" }).fitValid).toBe(false);
  });
});
