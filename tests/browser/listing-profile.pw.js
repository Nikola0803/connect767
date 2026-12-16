import { expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("a wide cover without stored dimensions occupies the full directory card frame", async ({ page }) => {
  const url = `${mockCmsUrl}/wide-cover.svg`;
  await page.route(url, (route) => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="100%" height="100%"/></svg>',
  }));
  await mockCms(page, {
    "GET /wp/v2/listing": [{
      id: 211,
      slug: "wide-logo",
      title: { rendered: "Wide Logo" },
      featured_image: { url },
    }],
  });
  await openRoute(page, `${mockCmsUrl}/listings`);
  const image = page.getByRole("img", { name: /Wide Logo/ });
  await image.scrollIntoViewIfNeeded();
  await expect(image).toHaveJSProperty("naturalWidth", 1600);
  await expect(image).toHaveCSS("object-fit", "contain");
  // The global img height reset can override a full-height utility in the compiled CSS.
  await expect.poll(() => image.evaluate((photo) => {
    const frame = photo.parentElement;
    const backdrop = frame.querySelector('img[aria-hidden="true"]');
    return frame.clientHeight > 0 && photo.clientHeight === frame.clientHeight &&
      backdrop?.clientHeight === frame.clientHeight;
  })).toBe(true);
});

test("long listing names wrap in the public profile heading", async ({ page }) => {
  const title = "Yamaha Engines: Outboard Service, Marine Repairs, Parts, and Preventive Maintenance";
  const slug = "marine-service-profile";

  await mockCms(page, {
    "GET /wp/v2/listing": [{
      id: 200,
      slug,
      title: { rendered: title },
      content: { rendered: "Marine engine service and repair." },
      meta: { logo: "/connect767-favicon.png", verified: true },
    }],
  });

  await page.setViewportSize({ width: 320, height: 900 });
  await openRoute(page, `${mockCmsUrl}/listings/${slug}`);
  await expect(page.locator("main h1")).toHaveCount(1);
  const heading = page.getByRole("heading", { level: 1 });
  const name = heading.getByText(title, { exact: true });
  await expect(name).toBeVisible();
  await expect(page.getByRole("button", { name: /\bSave$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();

  for (const width of [320, 884, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => name.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeLessThanOrEqual(1);
    await expectReflow(page, `listing profile at ${width}px`);
  }
});

test("Services scrolls to the service description when the listing has amenities", async ({ page }) => {
  const slug = "service-navigation-profile";
  await mockCms(page, {
    "GET /wp/v2/listing": [{
      id: 202,
      slug,
      title: { rendered: "Island Design" },
      content: { rendered: "Custom clothing and accessories for special occasions. ".repeat(40) },
      acf: { amenities: ["Available on weekends"] },
    }],
  });
  await openRoute(page, `${mockCmsUrl}/listings/${slug}`);

  const about = page.getByRole("heading", { name: "About our Services" });
  await expect(page.getByRole("heading", { name: "Amenities", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Profile sections" }).getByRole("button", { name: "Services", exact: true }).click();

  await expect.poll(() => about.evaluate((heading) => {
    const offset = parseFloat(getComputedStyle(heading).scrollMarginTop);
    return Math.abs(heading.getBoundingClientRect().top - offset);
  })).toBeLessThanOrEqual(2);
});

test("every mobile share option is reachable above the bottom navigation", async ({ page }) => {
  const slug = "dj-share-profile";
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", { configurable: true, value: async () => {} });
  });
  await mockCms(page, {
    "GET /wp/v2/listing": [{
      id: 201,
      slug,
      title: { rendered: "DeeJay Pro" },
      content: { rendered: "DJ services." },
    }],
  });
  await page.setViewportSize({ width: 390, height: 650 });
  await openRoute(page, `${mockCmsUrl}/listings/${slug}`);
  const trigger = page.getByRole("button", { name: "Share", exact: true });
  await trigger.click();
  const menu = page.getByRole("menu");
  const options = menu.getByRole("menuitem");
  await expect(options).toHaveCount(13);

  for (const viewport of [{ width: 390, height: 650 }, { width: 320, height: 420 }]) {
    await page.setViewportSize(viewport);
    for (const option of await options.all()) {
      await option.scrollIntoViewIfNeeded();
      await option.click({ trial: true });
    }
    await expect(menu.getByRole("menuitem", { name: "Text message" })).toBeInViewport({ ratio: 1 });
    await expect(menu.getByRole("button", { name: "Close share menu" })).toBeInViewport({ ratio: 1 });
  }

  // Mobile browser controls can shrink the visible area while the layout viewport stays the same.
  const visibleArea = { top: 30, height: 250 };
  await page.evaluate(({ top, height }) => {
    const viewport = window.visualViewport;
    Object.defineProperties(viewport, {
      offsetTop: { configurable: true, value: top },
      height: { configurable: true, value: height },
    });
    viewport.dispatchEvent(new Event("resize"));
  }, visibleArea);
  await expect.poll(() => menu.evaluate((element) => element.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(visibleArea.top + visibleArea.height);
  expect(await menu.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  await menu.getByRole("menuitem", { name: "Text message" }).click({ trial: true });

  await menu.getByRole("button", { name: "Close share menu" }).click();
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
