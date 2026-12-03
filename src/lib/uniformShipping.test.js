import { describe, expect, it } from "vitest";
import { DOMINICA_PICKUP_FEE_USD, uniformAiDesignerFee, uniformShippingRate } from "./uniformShipping";

describe("Custom Uniform Studio shipping zones", () => {
  it.each(["US", "CA", "MX"])("charges North America rates for %s", (country) => {
    expect(uniformShippingRate(country, 1)).toMatchObject({ zone: "north-america", amount: 300 });
    expect(uniformShippingRate(country, 49)).toMatchObject({ zone: "north-america", amount: 300 });
    expect(uniformShippingRate(country, 50)).toMatchObject({ zone: "north-america", amount: 450 });
    expect(uniformShippingRate(country, 51)).toMatchObject({ zone: "north-america", amount: 450 });
  });

  it.each(["DM", "JM", "TT", "PR", "VG"])("charges Caribbean rates for %s", (country) => {
    expect(uniformShippingRate(country, 10)).toMatchObject({ zone: "caribbean", amount: 500, rangeLabel: "10–21 units" });
    expect(uniformShippingRate(country, 21)).toMatchObject({ zone: "caribbean", amount: 500, rangeLabel: "10–21 units" });
    expect(uniformShippingRate(country, 22)).toMatchObject({ zone: "caribbean", amount: 650, rangeLabel: "22–30 units" });
    expect(uniformShippingRate(country, 30)).toMatchObject({ zone: "caribbean", amount: 650, rangeLabel: "22–30 units" });
    expect(uniformShippingRate(country, 31)).toMatchObject({ zone: "caribbean", amount: 750, rangeLabel: "31–50 units" });
    expect(uniformShippingRate(country, 50)).toMatchObject({ zone: "caribbean", amount: 750, rangeLabel: "31–50 units" });
    expect(uniformShippingRate(country, 51)).toMatchObject({ zone: "caribbean", amount: 1000 });
  });

  it("preserves the existing rate for eligible sub-10-unit Caribbean orders", () => {
    expect(uniformShippingRate("DM", 9)).toMatchObject({ zone: "caribbean", amount: 450, rangeLabel: "under 10 units" });
  });

  it.each([
    [10, 450, "10–21 units"],
    [21, 450, "10–21 units"],
    [22, 600, "22–50 units"],
    [50, 600, "22–50 units"],
    [51, 800, "more than 50 units"],
  ])("preserves the Ready-Made Caribbean rate for %i units", (units, amount, rangeLabel) => {
    expect(uniformShippingRate("DM", units, "shipping", "ready-made")).toMatchObject({ amount, rangeLabel });
  });

  it("does not quote unsupported destinations", () => {
    expect(uniformShippingRate("GB", 22)).toBeNull();
  });

  it("applies the flat US$60 pickup-service fee only in Dominica", () => {
    expect(uniformShippingRate("DM", 22, "local-pickup")).toMatchObject({
      zone: "local-pickup",
      amount: DOMINICA_PICKUP_FEE_USD,
      label: "Dominica pickup service · US$60.00",
    });
    expect(DOMINICA_PICKUP_FEE_USD).toBe(60);
    expect(uniformShippingRate("US", 22, "local-pickup")).toBeNull();
  });

  it("adds the fixed Connect767 Design Fee only below $1,500 after shipping", () => {
    expect(uniformAiDesignerFee(1177, 300)).toBe(50);
    expect(uniformAiDesignerFee(899, 600)).toBe(50);
    expect(uniformAiDesignerFee(1200, 300)).toBe(0);
    expect(uniformAiDesignerFee(1177, 600)).toBe(0);
  });
});

