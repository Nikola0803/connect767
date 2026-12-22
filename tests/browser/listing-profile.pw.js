import { expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("Smart fills transparent cover corners without zooming the photo or changing gallery slides", async ({ page }) => {
  const url = `${mockCmsUrl}/rounded-cover.png`;
  const slide = `${mockCmsUrl}/other.png`;
  await page.route((request) => [url, slide].includes(request.href), (route) => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="100%" height="100%" rx="160" fill="#006640"/></svg>',
  }));
  await mockCms(page, {
    "GET /wp/v2/listing": [{
      id: 214, slug: "rounded-cover", title: { rendered: "Round Studio" }, featured_image: { url },
      acf: { cover_fit: "smart", gallery: [{ url: slide, alt: "Another slide" }] },
    }],
  });
  await openRoute(page, `${mockCmsUrl}/listings/rounded-cover`, "Round Studio");
  const frame = page.locator("#listing-gallery section");
  const photo = frame.locator("img");
  await expect(photo).toHaveCSS("object-fit", "cover");
  await expect(photo).toHaveCSS("transform", "none");
  // Sample just inside the frame's own radius, outside the source photo's curve.
  const screenshot = await frame.screenshot({ scale: "css", animations: "disabled" });
  const corners = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = "data:image/png;base64," + base64;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    return [10, image.width - 11].flatMap((x) =>
      [10, image.height - 11].map((y) => Array.from(ctx.getImageData(x, y, 1, 1).data)),
    );
  }, screenshot.toString("base64"));
  for (const [red, green, blue] of corners) {
    expect(red).toBeLessThan(45);
    expect(green).toBeGreaterThan(85);
    expect(blue).toBeLessThan(100);
  }
  await page.getByRole("button", { name: "Next image" }).click();
  await expect(photo).toHaveAttribute("alt", "Another slide");
  await expect(photo).toHaveJSProperty("naturalWidth", 1600);
  await expect(frame.locator(".listing-cover-corners")).toHaveCount(0);
  await page.getByRole("button", { name: "Previous image" }).click();
  await expect(frame.locator(".listing-cover-corners")).toHaveCount(1);
});

test("Full image keeps the whole cover visible even after a previous crop", async ({ page }) => {
  const url = `${mockCmsUrl}/wide-cover.svg`;
  await page.route(url, (route) => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="100%" height="100%"/></svg>',
  }));
  await mockCms(page, {
    "GET /connect767/v1/network/status": { profiles: { 211: { type: "business", canFollow: true } } },
    "GET /wp/v2/listing": [{
      id: 211,
      slug: "wide-logo",
      title: { rendered: "Wide Logo" },
      featured_image: { url },
      acf: { category_slug: "it-support", verified: true, years_experience: "20", price_tier: "$$", cover_fit: "contain", cover_position: "70% 25%", cover_zoom: 1.25 },
    }],
  });
  await openRoute(page, `${mockCmsUrl}/listings`);
  for (const view of ["Grid", "List"]) {
    if (view === "List") await page.getByRole("button", { name: "List view" }).click();
    const image = page.getByRole("img", { name: /Wide Logo/ });
    await image.evaluate((el) => el.closest("article").scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(image).toHaveJSProperty("naturalWidth", 1600);
    await expect(image).toHaveCSS("object-fit", "contain");
    await expect(image).toHaveCSS("object-position", "50% 50%");
    await expect(image).toHaveCSS("transform", "none");
    const frame = image.locator("..");
    await expect(frame.locator("img")).toHaveCount(1);
    await expect(frame).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(image).toBeVisible();
    const dimensions = await image.evaluate((photo) => {
      const parent = photo.parentElement;
      return [parent.clientWidth, parent.clientHeight, photo.clientWidth, photo.clientHeight];
    });
    const [width, height, photoWidth, photoHeight] = dimensions;
    expect(Math.abs(height - width * 0.75)).toBeLessThanOrEqual(1);
    expect([photoWidth, photoHeight]).toEqual([width, height]);
    const edges = frame.locator(".listing-cover-edges");
    await expect(edges).toHaveAttribute("data-axis", "y");
    await expect(edges).toHaveCSS("flex-direction", "column");
    const strips = await edges.locator("span").evaluateAll((nodes) => nodes.map((node) => ({
      height: node.getBoundingClientRect().height,
      blur: getComputedStyle(node, "::before").filter,
    })));
    expect(strips).toHaveLength(2);
    for (const strip of strips) {
      expect(Math.abs(strip.height - height / 8)).toBeLessThan(1.5);
      expect(strip.blur).toContain("blur(");
    }
    await expect(image).toHaveCSS("filter", "none");
    const card = page.getByRole("article").filter({ hasText: "Wide Logo" });
    // Firefox can wrap a short name when the heading shrink-wraps its verification badge.
    const heading = card.getByRole("heading", { level: 3 });
    await expect(heading.getByRole("img", { name: "Verified profile" })).toBeVisible();
    expect(await heading.evaluate((el) => el.parentElement.clientWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const name = heading.getByText("Wide Logo", { exact: true });
    expect(await name.evaluate((el) =>
      Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)),
    )).toBe(1);
    await expect(card.getByTestId("listing-highlights")).toHaveText(/IT Support.*20 Yrs\. Exp/);
    await expect(card).not.toContainText(/New listing|\$\$/);
    const follow = card.getByRole("link", { name: "Sign in to follow Wide Logo" });
    const profile = card.getByRole("link", { name: "View profile for Wide Logo" });
    await expect(follow).toBeVisible();
    const [left, right] = await Promise.all([follow.boundingBox(), profile.boundingBox()]);
    expect(left.x + left.width).toBeLessThan(right.x);
    expect(Math.abs(left.y - right.y)).toBeLessThan(2);
  }

  await page.getByRole("link", { name: "View profile for Wide Logo" }).click();
  const profile = page.locator("#listing-gallery section img");
  await expect(profile).toHaveAttribute("src", url);
  await expect(profile).toHaveCSS("object-fit", "contain");
  await expect(profile).toHaveCSS("transform", "none");
});

test("Reposition retains the same 4:3 crop on the directory, profile and saved listing", async ({ page }) => {
  const url = `${mockCmsUrl}/manual-cover.svg`;
  await page.route(url, (route) => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="100%" height="100%"/></svg>',
  }));
  await mockCms(page, {
    "GET /wp/v2/listing": [{
      id: 213, slug: "studio", title: { rendered: "Island Studio" }, featured_image: { url },
      acf: {
        cover_fit: "manual-cover", cover_position: "70% 25%", cover_zoom: 1.25,
        gallery: [{ url: "https://example.test/other-photo.jpg", alt: "Other photo" }],
      },
    }],
  });
  async function expectCrop(image) {
    await image.scrollIntoViewIfNeeded();
    await expect(image).toHaveJSProperty("naturalWidth", 1600);
    await expect(image).toHaveCSS("object-fit", "cover");
    await expect(image).toHaveCSS("object-position", "70% 25%");
    await expect(image.locator("..").locator(".listing-cover-edges")).toHaveCount(0);
    const { width, height, scale, origin } = await image.evaluate((img) => ({
      width: img.clientWidth, height: img.clientHeight,
      scale: new DOMMatrix(getComputedStyle(img).transform).a,
      origin: img.style.transformOrigin,
    }));
    expect(Math.abs(height - width * 0.75)).toBeLessThanOrEqual(1);
    expect(scale).toBe(1.25);
    // Firefox includes the default z offset in the serialized 2D origin.
    expect(origin).toMatch(/^70% 25%(?: 0px)?$/);
  }

  await openRoute(page, `${mockCmsUrl}/listings`, "Island Studio");
  const card = page.getByRole("img", { name: /Island Studio/ });
  await expectCrop(card);
  await page.getByRole("button", { name: "List view" }).click();
  await expectCrop(card);
  await page.getByRole("link", { name: "View profile for Island Studio" }).click();
  const hero = page.locator("#listing-gallery section img");
  await expectCrop(hero);
  await page.getByRole("button", { name: "Next image" }).click();
  await expect(hero).toHaveAttribute("alt", "Other photo");
  await expect(hero).toHaveCSS("object-fit", "contain");
  await expect(hero).toHaveCSS("transform", "none");

  const actions = page.getByRole("group", { name: "Profile actions" });
  await actions.getByRole("button", { name: "Save", exact: true }).click();
  await expect(actions.getByRole("button", { name: "Saved", exact: true })).toBeVisible();
  const saved = await openRoute(page, `${mockCmsUrl}/saved`, "Your saved listings");
  await expectCrop(saved.getByRole("img", { name: "Island Studio" }));
});

test("the verified listing name and featured profile actions share a row", async ({ page }) => {
  const title = "Kelson’s Auto Sales";
  const slug = "kelsons-auto-sales";
  await mockCms(page, {
    "GET /wp/v2/listing": [{
      id: 212, slug, title: { rendered: title },
      acf: { tier: "Classified", verified: true, category_slug: "automotive", years_experience: "23" },
    }],
    "GET /wp/v2/posts": [{
      id: 97, slug: "featured-story", title: { rendered: title }, acf: { related_listing_slug: slug },
    }],
    "GET /connect767/v1/network/status": { profiles: { 212: { type: "business", canFollow: true } } },
  });
  await openRoute(page, `${mockCmsUrl}/listings/${slug}`, /Kelson/);
  const heading = page.getByRole("heading", { level: 1 });
  const actions = page.getByRole("group", { name: "Profile actions" });
  const buttons = [
    actions.getByRole("link", { name: "Read Featured Story" }),
    actions.getByRole("button", { name: "Save" }),
    actions.getByRole("button", { name: "Share" }),
    actions.getByRole("link", { name: `Sign in to follow ${title}` }),
  ];
  for (const button of buttons) await expect(button).toBeVisible();

  // The contact sidebar appears at 1024px, narrowing the header again.
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectReflow(page, `featured profile at ${width}px`);
    await expect(async () => {
      const name = await heading.boundingBox();
      const nameEnd = await heading.getByText(title, { exact: true }).evaluate((element) => (
        Array.from(element.getClientRects()).at(-1).right
      ));
      const badge = await heading.getByRole("img", { name: "Verified business" }).boundingBox();
      expect(badge.x).toBeGreaterThanOrEqual(nameEnd);
      let right = badge.x + badge.width;
      for (const button of buttons) {
        const box = await button.boundingBox();
        expect(box.x).toBeGreaterThan(right);
        expect(Math.abs(box.y + box.height / 2 - name.y - name.height / 2)).toBeLessThan(4);
        right = box.x + box.width;
      }
    }).toPass({ timeout: 2000 });
  }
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
  const about = page.getByRole("heading", { level: 2, name: "About", exact: true });
  const reviews = page.getByRole("heading", { level: 2, name: /^Reviews\b/ });
  await expect(name).toBeVisible();
  await expect.poll(() => name.evaluate((element) => element.getClientRects().length)).toBeGreaterThan(1);
  await expect(page.getByRole("button", { name: /\bSave$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();

  for (const width of [320, 390, 640, 884, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const fontSize = width < 640 ? "20px" : "22px";
    for (const profileHeading of [heading, about, reviews]) {
      await expect(profileHeading).toHaveCSS("font-size", fontSize);
    }
    // Inline names have no clientWidth. Check every rendered line against the heading.
    await expect.poll(() => name.evaluate((element) => {
      const bounds = element.closest("h1").getBoundingClientRect();
      return Array.from(element.getClientRects()).every((line) =>
        line.left >= bounds.left - 1 && line.right <= bounds.right + 1,
      );
    })).toBe(true);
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

  const about = page.getByRole("heading", { name: "About", exact: true });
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
