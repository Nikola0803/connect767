import { capture, expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

const product = {
  id: 744,
  slug: "island-crew-shirt",
  name: "Island Crew Shirt",
  description: "A soft cotton crew neck with an embroidered Connect767 mark.",
  price: "35.00",
  stock_status: "instock",
  images: [{ src: mockCmsUrl + "/connect767-favicon.png" }],
};
const endpoint = "/connect767/v1/shop/products/" + product.id + "/reviews";
const empty = { reviews: [], total: 0, totalPages: 0, ratingCount: 0, averageRating: 0, reviewsOpen: true };

async function openReviews(page, data, routes = {}) {
  await mockCms(page, {
    "GET /connect767/v1/shop/products": [{
      ...product, review_data: data, average_rating: String(data.averageRating), rating_count: data.ratingCount,
    }],
    ...routes,
  });
  const main = await openRoute(page, mockCmsUrl + "/shop/" + product.slug, product.name);
  const heading = main.getByRole("heading", { name: /Customer reviews/i });
  await expect(heading).toBeVisible();
  const link = main.getByRole("link", { name: /out of 5 · \d+ rating|Write the first review/i });
  if (data.reviewsOpen || data.ratingCount) {
    await link.click();
    await expect(heading).toBeInViewport();
  }
  return main;
}

async function captureReviews(page, testInfo, name) {
  if (!process.env.C767_EVIDENCE_DIR) return;
  const section = page.locator("#product-reviews");
  await section.evaluate((element) => element.scrollIntoView({ block: "start", behavior: "instant" }));
  await capture(page, testInfo, name);
}

async function productSchema(page) {
  const read = () => page.locator('script[type="application/ld+json"]').evaluateAll((scripts) =>
    scripts.flatMap((script) => {
      const data = JSON.parse(script.textContent);
      return data["@graph"] || [data];
    }).filter((node) => node["@type"] === "Product")
  );
  await expect.poll(read).toHaveLength(1);
  const [item] = await read();
  expect(item.name).toBe(product.name);
  expect(item.offers.priceCurrency).toBe("USD");
  expect(Number(item.offers.price)).toBe(35);
  return item;
}

test("Shop displays approved reviews and the matching product rating across pages", async ({ page }, testInfo) => {
  const reviews = [
    ["Avery James", 5, "The embroidery still looks sharp after several washes."],
    ["Blair George", 4, "Light enough to wear on a hot afternoon."],
    ["Charlie Henry", 5, "The medium fit exactly as the size guide suggested."],
    ["Drew John", 4, "The fabric is softer than I expected."],
    ["Ellis Thomas", 5, "The collar holds its shape."],
    ["Frankie Roy", 4, "A comfortable shirt for weekend trips."],
  ].map(([author, rating, text], index) => ({
    id: 60 - index, author, rating, text, verified: true, date: "2026-07-" + (21 - index) + "T12:00:00Z",
  }));
  const first = { reviews: reviews.slice(0, 5), total: 6, totalPages: 2, ratingCount: 6, averageRating: 4.5, reviewsOpen: true };
  const pages = [];
  const main = await openReviews(page, first, {
    ["GET " + endpoint]: (_, url) => {
      pages.push(url.searchParams.get("page"));
      return { ...first, reviews: reviews.slice(5) };
    },
  });
  await expect(main).toContainText("4.5");
  await expect(main).toContainText(reviews[0].author);
  await expect(main).toContainText(reviews[0].text);
  await expect(main).not.toContainText(reviews[5].text);
  const item = await productSchema(page);
  expect(Number(item.aggregateRating.ratingValue)).toBe(4.5);
  expect(Number(item.aggregateRating.ratingCount ?? item.aggregateRating.reviewCount)).toBe(6);
  const newest = [item.review].flat().find((review) => review?.author.name === reviews[0].author);
  expect(newest).toBeDefined();
  expect(newest.reviewBody).toBe(reviews[0].text);
  expect(Number(newest.reviewRating.ratingValue)).toBe(5);
  await expectReflow(page, "Shop reviews");
  await captureReviews(page, testInfo, "shop-approved-reviews");

  const more = main.getByRole("button", { name: /Show more reviews/i });
  await more.click();
  await expect(main).toContainText(reviews[5].text);
  await expect(main.getByText(reviews[0].text, { exact: true })).toHaveCount(1);
  await expect(more).toHaveCount(0);
  expect(pages).toEqual(["2"]);
  await expectReflow(page, "Expanded Shop reviews");
});

test("keyboard review submission keeps pending text and order details out of public markup", async ({ page }, testInfo) => {
  const submissions = [];
  const main = await openReviews(page, empty, {
    ["POST " + endpoint]: (request) => {
      submissions.push(request.postDataJSON());
      return { status: "pending" };
    },
  });
  const initial = await productSchema(page);
  expect(initial).not.toHaveProperty("aggregateRating");
  expect(initial).not.toHaveProperty("review");

  await main.getByRole("button", { name: /Write a review/i }).press("Enter");
  const review = {
    orderId: 817463, email: "buyer@example.test", author: "Jordan Taylor",
    rating: 5, text: "The navy crew shirt fits perfectly and arrived on time.",
  };
  await main.getByLabel(/Order number/i).fill(String(review.orderId));
  await main.getByLabel(/Billing email/i).fill(review.email);
  await main.getByLabel(/Public name/i).fill(review.author);
  await main.getByRole("radio", { name: "4 stars", exact: true }).press("Space");
  await page.keyboard.press("ArrowRight");
  await expect(main.getByRole("radio", { name: "5 stars", exact: true })).toBeChecked();
  await main.getByLabel(/Your review/i).fill(review.text);
  await expectReflow(page, "Shop review form");
  await captureReviews(page, testInfo, "shop-review-form");
  const submit = main.getByRole("button", { name: /Submit review/i });
  await submit.press("Enter");
  await expect(submit).toBeHidden();
  await expect(main).toContainText(/approval/i);
  expect(submissions).toHaveLength(1);
  const { orderId, rating, ...fields } = submissions[0];
  expect({ ...fields, orderId: Number(orderId), rating: Number(rating) }).toEqual(review);
  const schema = (await page.locator('script[type="application/ld+json"]').allTextContents()).join("");
  for (const value of [review.text, review.email, String(review.orderId)]) {
    await expect(main).not.toContainText(value);
    expect(schema).not.toContain(value);
  }
  expect(await productSchema(page)).toEqual(initial);
  await expectReflow(page, "Pending Shop review");
});

test("closing submissions preserves previously approved reviews", async ({ page }) => {
  const approved = { id: 11, author: "Morgan Jean", rating: 4, text: "The seams are well finished.", date: "2026-04-15T12:00:00Z", verified: true };
  const main = await openReviews(page, {
    reviews: [approved], total: 1, totalPages: 1, ratingCount: 1, averageRating: 4, reviewsOpen: false,
  });
  await expect(main).toContainText(approved.text);
  await expect(main.getByRole("button", { name: /Write a review/i })).toHaveCount(0);
  await expect(main.getByLabel(/Billing email/i)).toHaveCount(0);
  await expectReflow(page, "Closed Shop reviews");
});

test("an unsuccessful purchase check keeps the review editable and private", async ({ page }) => {
  const main = await openReviews(page, empty);
  await page.route(mockCmsUrl + "/wp-json" + endpoint, (route) => route.fulfill({
    status: 403, json: { message: "We could not verify a paid purchase of this product with those details." },
  }));
  const toggle = main.getByRole("button", { name: "Write a review" });
  await toggle.click();
  await main.getByLabel("Order number").fill("818");
  await main.getByLabel("Billing email").fill("buyer@example.test");
  await main.getByLabel("Public name").fill("Sam");
  await main.getByRole("radio", { name: "4 stars", exact: true }).press("Space");
  await main.getByLabel("Your review").fill("My private draft.");
  const submit = main.getByRole("button", { name: "Submit review" });
  await submit.click();
  await expect(main.getByRole("alert")).toContainText("could not verify");
  await expect(main.getByLabel("Your review")).toHaveValue("My private draft.");
  await expect(submit).toBeEnabled();
  expect(await productSchema(page)).not.toHaveProperty("review");
  await main.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(toggle).toBeFocused();
});

test("a Shop requiring sign-in returns buyers to the product review section", async ({ page }) => {
  const main = await openReviews(page, { ...empty, loginRequired: true });
  await expect(main.getByRole("link", { name: "Sign in to review" })).toHaveAttribute(
    "href", "/auth/login?redirect=%2Fshop%2Fisland-crew-shirt%23product-reviews&buyer=1",
  );
  await expect(main.getByLabel("Order number")).toHaveCount(0);
});
