import AxeBuilder from "@axe-core/playwright";
import { capture, expect, expectReflow, openRoute, test } from "./fixtures";

test("mobile navigation opens by touch and unlocks when resized to desktop", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoute(page, "/", /Dominica.s Online Directory/i);
  const open = page.getByRole("button", { name: "Open menu" });
  if (testInfo.project.use.hasTouch) await open.tap();
  else await open.click();
  await expect(page.getByRole("navigation", { name: "Mobile menu" })).toBeVisible();
  await capture(page, testInfo, "mobile-navigation");

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("navigation", { name: "Mobile menu" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).overflowY)).not.toBe("hidden");
});

test("directory search works and the filter dialog closes without trapping scroll", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoute(page, "/listings", /Businesses & Professionals/i);
  const search = page.getByRole("searchbox", { name: "Search directory listings" });
  await search.fill("Kalinago");
  await expect(page.getByRole("link", { name: /Kalinago Tours/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Finance Focus Consultancy/ })).toHaveCount(0);

  const openFilters = page.getByRole("button", { name: /Filters/ });
  await openFilters.click();
  const filters = page.getByRole("dialog", { name: "Directory filters" });
  await expect(filters).toBeVisible();
  await expect(filters.getByRole("button", { name: "Close filters" })).toBeFocused();
  await capture(page, testInfo, "directory-filters");
  await filters.getByRole("button", { name: "Close filters" }).press("Escape");
  await expect(filters).toHaveCount(0);
  await expect(openFilters).toBeFocused();

  await openFilters.click();
  await page.setViewportSize({ width: 820, height: 600 });
  await expect(filters).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).overflowY)).not.toBe("hidden");
});

test("listing plan selection and the draft survive changing orientation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoute(page, "/listings/submit", /listing plan|Create your listing/i);
  await page.getByRole("button", { name: "Select Free Listing" }).click();
  await page.locator("#accountName").fill("Mobile Audit");
  await page.locator("#accountEmail").fill("mobile-registration@example.test");
  await page.locator("#accountPassword").fill("OnlyALocalFixture123");
  await page.locator("#accountConfirmPassword").fill("OnlyALocalFixture123");
  await page.getByRole("checkbox", { name: /Terms and Privacy Policy/ }).check();
  await page.getByRole("button", { name: /Continue/ }).click();
  const title = page.getByPlaceholder("e.g. Cocoa Palm Bistro or James Brown");
  await expect(title).toBeVisible();
  await title.fill("Mobile sample listing");
  await page.setViewportSize({ width: 820, height: 390 });
  await expect(title).toHaveValue("Mobile sample listing");
  await expectReflow(page, "listing form in landscape");
});

test("mobile in-app browser autofill is accepted even without React input events", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoute(page, "/listings/submit", /listing plan|Create your listing/i);
  await page.getByRole("button", { name: "Select Free Listing" }).click();

  // Instagram and Messenger on iOS can update the native controls without
  // dispatching the events controlled React inputs normally receive.
  await page.evaluate(() => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setValue.call(document.querySelector("#accountName"), "Mobile Autofill Owner");
    setValue.call(document.querySelector("#accountEmail"), "mobile-autofill@example.test");
    setValue.call(document.querySelector("#accountPassword"), "OnlyALocalFixture123");
    setValue.call(document.querySelector("#accountConfirmPassword"), "OnlyALocalFixture123");
  });

  // Accepting the terms redraws the account panel after the browser fills it.
  await page.getByRole("checkbox", { name: /Terms and Privacy Policy/ }).check();
  await expect(page.getByLabel("Account email")).toHaveValue("mobile-autofill@example.test");

  await page.getByRole("button", { name: /Continue/ }).click();
  await expect(page.locator("#businessName")).toBeVisible();
  await expect(page.locator("#businessName")).toHaveValue("Mobile Autofill Owner");
  await expect(page.locator("#contactEmail")).toHaveCount(0);
});

test("the signed-out dashboard preserves its destination on sign-in", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/auth\/login/);
  const email = page.getByLabel(/^Email/);
  const password = page.getByLabel(/^Password/, { exact: false });
  await expect(email).toHaveAttribute("type", "email");
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await email.fill("mobile-audit@example.test");
  await password.fill("OnlyALocalFixture123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/(?:dashboard|listings\/submit)/);
  await expectReflow(page, "signed-in dashboard or first-listing onboarding");
});

test("sign-in controls and the directory search have accessible names", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "android-chromium", "Axe runs once per page");
  for (const [path, ready] of [["/auth/login", /Sign in/i], ["/listings", /Businesses & Professionals/i]]) {
    await openRoute(page, path, ready);
    const result = await new AxeBuilder({ page })
      .include("main")
      .withRules(["button-name", "label", "link-name", "aria-valid-attr-value"])
      .analyze();
    expect(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })), path).toEqual([]);
  }
});
