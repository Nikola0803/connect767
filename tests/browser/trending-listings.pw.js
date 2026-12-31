import { expect, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("Trending Listings aligns cards and profile actions with different amounts of content", async ({ page }) => {
  const business = { type: "business", canFollow: true };
  await mockCms(page, {
    "GET /wp/v2/listing": [
      {
        id: 41, slug: "island-it", title: { rendered: "Island IT" },
        acf: { tier: "Classified", payment_status: "paid", category_slug: "it-support", years_experience: "4" },
      },
      {
        id: 42,
        slug: "island-tours",
        title: { rendered: "Island Hiking and Rainforest Tours" },
        acf: {
          tier: "Free",
          featured: true,
          description: "Discover waterfalls, hot springs and coastal trails with a local guide.",
          booking_enabled: true,
          booking_duration_minutes: 30,
          review_count: 6,
          rating: 5,
        },
      },
    ],
    "GET /connect767/v1/network/status": { profiles: { 41: business, 42: business } },
  });
  const main = await openRoute(page, mockCmsUrl, "Trending Listings");
  const cards = main.locator("[data-carousel-card] article");
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: "Island IT" })).toContainText("4 Yrs. Exp");
  await expect(cards.getByText(/Book · Free/)).toHaveCount(1);
  await expect(cards.getByRole("link", { name: /Sign in to follow/ })).toHaveCount(2);
  await cards.first().scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);

  const coarsePointer = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const firstCard = cards.first();
  const actions = [
    firstCard.getByRole("link", { name: /Sign in to follow/ }),
    firstCard.getByRole("link", { name: /View profile for/ }),
  ];
  for (const action of actions) {
    await expect(action.locator(".directory-card-action-pill")).toHaveCSS("height", "20px");
    await expect(action).toHaveCSS("height", coarsePointer ? "44px" : "24px");
  }

  // Measure the articles themselves, including slides outside the mobile viewport.
  const [first, second] = await cards.evaluateAll((articles) => articles.map((article) => ({
    height: article.getBoundingClientRect().height,
    actionTop: article.querySelector('a[aria-label^="View profile for"]').getBoundingClientRect().top,
  })));
  expect(Math.abs(first.height - second.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(first.actionTop - second.actionTop)).toBeLessThanOrEqual(1);
});

test("Trending Listings filters eligible profiles and shows newest Classified first", async ({ page }) => {
  const paid = { tier: "Classified", payment_status: "paid", featured: false };
  await mockCms(page, {
    "GET /wp/v2/listing": [
      { id: 51, slug: "promoted", title: { rendered: "Promoted" }, date_gmt: "2026-12-03T12:00:00", acf: { tier: "Free", featured: true } },
      { id: 52, slug: "older", title: { rendered: "Older" }, date_gmt: "2026-12-01T12:00:00", acf: paid },
      { id: 53, slug: "regular", title: { rendered: "Regular" }, acf: { tier: "Free" } },
      { id: 50, slug: "newer", title: { rendered: "Newer" }, date_gmt: "2026-12-02T12:00:00", acf: paid },
    ],
    "GET /connect767/v1/network/status": { profiles: {} },
  });
  const main = await openRoute(page, mockCmsUrl, "Trending Listings");
  const section = main.locator("section").filter({ has: page.getByRole("heading", { name: "Trending Listings" }) });
  const titles = section.locator("[data-carousel-card] h3");
  await expect(titles).toHaveText(["Newer", "Older", "Promoted"]);
  for (const [tab, expected] of [
    ["Classified", ["Newer", "Older"]],
    ["Free", ["Promoted"]],
    ["All", ["Newer", "Older", "Promoted"]],
  ]) {
    await section.getByRole("button", { name: tab, exact: true }).click();
    await expect(titles).toHaveText(expected);
  }
});
