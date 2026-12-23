import { expect, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("Trending Listings aligns cards and profile actions with different amounts of content", async ({ page }) => {
  const business = { type: "business", canFollow: true };
  await mockCms(page, {
    "GET /wp/v2/listing": [
      { id: 41, slug: "island-it", title: { rendered: "Island IT" }, acf: { category_slug: "it-support", years_experience: "4" } },
      {
        id: 42,
        slug: "island-tours",
        title: { rendered: "Island Hiking and Rainforest Tours" },
        acf: {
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
    await expect(action.locator(".directory-card-action-pill")).toHaveCSS("height", "16px");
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
