import { readFile } from "node:fs/promises";
import { auditWidths, capture, expect, expectReflow, openRoute, test } from "./fixtures";

// Routes using CMS records or protected states have their own browser or API fixtures.
const routeCases = [
  ["/", "/", /Dominica.s Online Directory/i],
  ["/shop", "/shop", /Island-made\. World-ready\./i],
  ["/shop/:slug", "/shop/nonexistent-mobile-audit-product", /Product not found|not available/i],
  ["/checkout", "/checkout", /cart is empty/i],
  ["/checkout/thank-you", "/checkout/thank-you", /Check your order status/i],
  ["/listings", "/listings", /Businesses & Professionals/],
  ["/listings/:slug", "/listings/kalinago-tours", /Kalinago Tours/],
  ["/listings/:slug/shop", "/listings/james-local-fruits/shop?designPreview=1", /James Local Fruits/],
  ["/listings/submit", "/listings/submit", /Create your listing|Choose your listing/i],
  ["/listings/:slug/edit", "/listings/kalinago-tours/edit", /listing|sign in/i],
  ["/community", "/community", /Community Feed/],
  ["/match", "/match", /What are you looking for/i],
  ["/saved", "/saved", /Saved Listings/i],
  ["/auth/login", "/auth/login", /Sign in/i],
  ["/auth/register", "/auth/register", /Register|Create your listing|Choose your listing/i],
  ["/auth/register/buyer", "/auth/register/buyer?redirect=%2Fcheckout%3Fstep%3Droster", "Create your buyer account"],
  ["/auth/register/member", "/auth/register/member?redirect=%2Flistings%2Fkalinago-tours", "Create your member account"],
  ["/auth/forgot-password", "/auth/forgot-password", /Forgot|Reset|Send/i],
  ["/auth/reset-password", "/auth/reset-password", /Reset|Invalid/i],
  ["/dashboard", "/dashboard", /Sign in/i],
  ["/dashboard/network", "/dashboard/network", /Sign in/i],
  ["/messages", "/messages", /Sign in/i],
  ["/my-bookings", "/my-bookings", "My Bookings"],
  ["/blog", "/blog", /Insights, Ideas & Opportunities/i],
  ["/blog/:slug", "/blog/spotlight-kalinago-tours", /Kalinago Tours/i],
  ["/uniforms", "/uniforms", "Custom Team Uniforms"],
  ["/shop/customize", "/shop/customize", /T-Shirt|Customize/i],
  ["/design-studio", "/design-studio", /What are we designing/i],
  ["/about", "/about", /About|Connect767/i],
  ["/help", "/help", /Help|Support/i],
  ["/privacy", "/privacy", /Privacy Policy/i],
  ["/terms", "/terms", /Terms/i],
  ["*", "/mobile-audit-missing-page", /404 Not found/i],
];

test("the responsive inventory covers every app route", async () => {
  const app = await readFile(new URL("../../src/App.jsx", import.meta.url), "utf8");
  const discovered = Array.from(app.matchAll(/<Route path="([^"]+)"/g), ([, path]) => path);
  expect(routeCases.map(([pattern]) => pattern).sort()).toEqual(discovered.sort());
});

for (const [pattern, path, ready] of routeCases) {
  test(`opens ${pattern} without page overflow`, async ({ page }) => {
    await openRoute(page, path, ready);
    await expectReflow(page, path);
  });
}

for (const [, path, ready] of routeCases.filter(([pattern]) => ["/", "/listings", "/listings/submit", "/shop", "/community", "/uniforms"].includes(pattern))) {
  test(`reflows ${path} through phone, foldable and tablet widths`, async ({ page }, testInfo) => {
    test.skip(!["android-chromium", "iphone-webkit"].includes(testInfo.project.name), "Width sweep runs on the two mobile engines");
    await page.setViewportSize({ width: auditWidths[0], height: 800 });
    await openRoute(page, path, ready);
    for (const width of auditWidths) {
      await page.setViewportSize({ width, height: width >= 768 ? 700 : 800 });
      await expectReflow(page, `${path} at ${width}px`);
    }

    await page.setViewportSize({ width: 820, height: 390 });
    await expectReflow(page, path + " in landscape");
    await page.setViewportSize({ width: 390, height: 820 });
    await expectReflow(page, path + " after returning to portrait");
    await capture(page, testInfo, "reflow-" + (path.slice(1).replaceAll("/", "-") || "home"));
  });
}
