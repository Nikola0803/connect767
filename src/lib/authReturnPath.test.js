import { describe, expect, it } from "vitest";
import { authRedirectHref, returnPathFor } from "./authReturnPath";

describe("authentication return paths", () => {
  it("preserves the page and query while restoring the interrupted checkout step", () => {
    const path = returnPathFor({ pathname: "/checkout", search: "?coupon=TEAM", hash: "" }, { step: "review" });
    expect(path).toBe("/checkout?coupon=TEAM&step=review");
    expect(authRedirectHref("login", path)).toBe("/auth/login?redirect=%2Fcheckout%3Fcoupon%3DTEAM%26step%3Dreview");
  });

  it("returns a studio user to the same sport, template and review step", () => {
    expect(returnPathFor(
      { pathname: "/uniforms", search: "?mode=scratch", hash: "" },
      { sport: "soccer", template: "blank-canvas", step: "review" },
    )).toBe("/uniforms?mode=scratch&sport=soccer&template=blank-canvas&step=review");
  });
});
