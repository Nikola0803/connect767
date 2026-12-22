import { describe, expect, it } from "vitest";
import { authRedirectHref, FOLLOWING_FEED_RETURN, isBuyerReturn, returnPathFor, safeAuthReturnPath, safeMemberReturnPath } from "./authReturnPath";

describe("authentication return paths", () => {
  it("allows buyer sign-in to return only to the specific Shop review section", () => {
    const path = "/shop/island-crew-shirt#product-reviews";
    expect(authRedirectHref("register", path, { buyer: true })).toBe("/auth/register/buyer?redirect=%2Fshop%2Fisland-crew-shirt%23product-reviews&buyer=1");
    expect(isBuyerReturn("/shop/item")).toBe(false);
    expect(isBuyerReturn("//outside.example" + path)).toBe(false);
    expect(isBuyerReturn("/shop/private/item#product-reviews")).toBe(false);
  });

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

  it("uses buyer registration for checkout and explicit Studio checkout while preserving business registration", () => {
    expect(authRedirectHref("register", "/checkout?step=roster")).toBe("/auth/register/buyer?redirect=%2Fcheckout%3Fstep%3Droster");
    expect(authRedirectHref("register", "/uniforms?step=review", { buyer: true })).toBe("/auth/register/buyer?redirect=%2Funiforms%3Fstep%3Dreview&buyer=1");
    expect(authRedirectHref("register", "/design-studio", { buyer: true })).toBe("/auth/register/buyer?redirect=%2Fdesign-studio&buyer=1");
    expect(authRedirectHref("register", "/listings/submit")).toBe("/auth/register?redirect=%2Flistings%2Fsubmit");
  });

  it("carries the member flow and safe listing return across auth pages", () => {
    const profile = "/listings/island-designer?tab=photos#network";
    expect(authRedirectHref("login", profile, { member: true })).toBe("/auth/login?redirect=%2Flistings%2Fisland-designer%3Ftab%3Dphotos%23network&member=1");
    expect(authRedirectHref("register", profile, { member: true })).toBe("/auth/register/member?redirect=%2Flistings%2Fisland-designer%3Ftab%3Dphotos%23network&member=1");
    expect(authRedirectHref("register", FOLLOWING_FEED_RETURN, { member: true })).toBe("/auth/register/member?redirect=%2Fcommunity%3Fview%3Dfollowing&member=1");
  });

  it.each(["/listings/submit", "/listings/%73ubmit", "/listings/owner/edit", "/listings/owner%2Fedit", "/checkout", "https://outside.example/listings/owner", "//outside.example/listings/owner"])("rejects invalid member destinations: %s", (path) => {
    expect(safeMemberReturnPath(path)).toBe("");
    expect(authRedirectHref("login", path, { member: true })).toBe("/auth/login?member=1");
  });

  it.each([
    "https://outside.example/checkout",
    "//outside.example/checkout",
    "/\\outside.example/checkout",
    "/%5coutside.example",
    "/%2foutside.example",
    "/%0a/checkout",
    "/checkout/../auth/login",
  ])("rejects open redirects and authentication loops: %s", (path) => {
    expect(safeAuthReturnPath(path)).toBe("");
    expect(authRedirectHref("login", path)).toBe("/auth/login");
  });
});
