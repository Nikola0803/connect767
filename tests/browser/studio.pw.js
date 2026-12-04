import { capture, expect, expectReflow, openRoute, test } from "./fixtures";

const sports = ["soccer", "basketball", "netball", "cricket", "goalkeeper", "other"];

for (const sport of sports) {
  test(`the ${sport} designer renders its garment at mobile size`, async ({ page }, testInfo) => {
    await openRoute(page, `/uniforms?mode=scratch&sport=${sport}`);
    const garment = page.getByTestId("uniform-foundation").locator("img").first();
    await expect(garment).toBeVisible();
    await expect.poll(() => garment.evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
    const box = await garment.boundingBox();
    expect(box.width).toBeGreaterThan(100);
    expect(box.height).toBeGreaterThan(80);
    await expectReflow(page, sport);
    if (["android-chromium", "iphone-webkit"].includes(testInfo.project.name)) await capture(page, testInfo, `designer-${sport}`);
  });
}

test("opening and closing Studio AI preserves the garment and prompt", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "desktop-chromium", "Mobile Studio navigation only");
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoute(page, "/uniforms?mode=scratch&sport=soccer");
  const ai = page.getByRole("button", { name: "Studio ai", exact: true });
  await ai.click();
  const prompt = page.getByRole("textbox", { name: "Message Connect767 AI" });
  await prompt.fill("Keep the existing Dominica green accents");
  await page.getByRole("button", { name: "Studio preview", exact: true }).click();
  await expect(page.getByTestId("uniform-foundation").locator("img").first()).toBeVisible();
  await ai.click();
  await expect(prompt).toHaveValue("Keep the existing Dominica green accents");
});

test("the Studio send control fits above a simulated mobile keyboard", async ({ page }, testInfo) => {
  test.skip(!["android-chromium", "iphone-webkit"].includes(testInfo.project.name), "Keyboard simulation runs on phone projects");
  await page.setViewportSize({ width: 320, height: 640 });
  await openRoute(page, "/uniforms?mode=scratch&sport=soccer");
  await page.getByRole("button", { name: "Studio ai", exact: true }).click();
  const prompt = page.getByRole("textbox", { name: "Message Connect767 AI" });
  await prompt.fill("Mobile keyboard test");
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    Object.defineProperty(viewport, "height", { value: 250, configurable: true });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator(".uniform-studio-shell")).toHaveAttribute("data-keyboard-open", "true");
  const send = page.getByRole("button", { name: "Send message", exact: true });
  await expect(send).toBeVisible();
  await send.scrollIntoViewIfNeeded();
  await expect.poll(async () => {
    const bounds = await send.boundingBox();
    return bounds ? bounds.y + bounds.height : Infinity;
  }).toBeLessThanOrEqual(251);
  await capture(page, testInfo, "studio-simulated-keyboard");
});

test("without WebGL the customizer keeps the 2D editor operable", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") return null;
      return getContext.call(this, type, ...args);
    };
  });
  await openRoute(page, "/shop/customize", /T-Shirt/i);
  await page.getByRole("button", { name: /T-Shirt/i }).first().click();
  await page.getByRole("button", { name: "3D View" }).click();
  await expect(page.getByRole("status").filter({ hasText: "3D preview is unavailable" })).toBeVisible();
  const views = page.getByRole("group", { name: "Garment views" });
  await views.getByRole("button", { name: "Back", exact: true }).click();
  await expect(views.getByRole("button", { name: "Back", exact: true })).toHaveAttribute("aria-pressed", "true");
  await capture(page, testInfo, "customizer-2d-fallback");
});
