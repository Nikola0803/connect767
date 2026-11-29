import { beforeEach, describe, expect, it } from "vitest";
import {
  formatUsd,
  getCurrencyDisclosure,
  getStoreCountryCode,
  setStoreCountryCode,
} from "./currency";

describe("store-country currency display", () => {
  beforeEach(() => window.localStorage.clear());

  it("defaults to United States pricing in USD", () => {
    expect(getStoreCountryCode()).toBe("US");
    expect(formatUsd(40)).toBe("$40.00 USD");
    expect(getCurrencyDisclosure()).toMatch(/listed in USD/i);
  });

  it("converts USD base prices to XCD for the Dominica store", () => {
    setStoreCountryCode("DM");
    expect(formatUsd(40)).toBe("EC$108.00 XCD");
    expect(getCurrencyDisclosure()).toMatch(/payments are processed in USD/i);
  });
});
