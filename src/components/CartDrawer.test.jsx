import { describe, expect, it } from "vitest";
import { readyMadeCartExtraLines } from "./CartDrawer";

describe("readyMadeCartExtraLines", () => {
  it("shows selected ready-made uniform extras in the cart drawer", () => {
    const items = [{ key: "team-kit", readyMade: true, uniformCategory: "soccer", qty: 10 }];
    const extras = {
      supporterEnabled: true,
      supporterJerseys: [{ size: "M", sleeve: "Long", quantity: 2 }],
      mixedSleeves: true,
      poloCollar: true,
    };
    const roster = [{ productKey: "team-kit", sleeve: "Long", quantity: 3 }];

    expect(readyMadeCartExtraLines(items, extras, roster)).toEqual([
      expect.objectContaining({ key: "supporter", quantity: 2, total: 30 }),
      expect.objectContaining({ key: "polo", quantity: 10, total: 20 }),
      expect.objectContaining({ key: "sleeves", quantity: 5, total: 10 }),
    ]);
  });

  it("ignores stale uniform extras when the cart only contains shop products", () => {
    expect(readyMadeCartExtraLines(
      [{ key: "sports-bra", readyMade: false, qty: 1 }],
      { supporterEnabled: true, supporterJerseys: [{ size: "M", quantity: 11 }] },
      [],
    )).toEqual([]);
  });
});
