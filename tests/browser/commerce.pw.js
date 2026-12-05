import { capture, expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

const product = {
  id: 410,
  slug: "mobile-audit-shirt",
  name: "Mobile Audit Shirt",
  description: "A synthetic catalogue record for responsive browsing.",
  type: "variable",
  price: "25.00",
  featured: true,
  stock_status: "instock",
  categories: [{ name: "T-Shirts", slug: "t-shirts" }],
  images: [{ src: "/favicon.png", width: 256, height: 256 }],
  attributes: [{ name: "Color", options: ["Green", "Gold"], variation: true }],
  variations: [
    { id: 411, attributes: { attribute_pa_color: "green" }, price: "25.00", stock_status: "instock" },
    { id: 412, attributes: { attribute_pa_color: "gold" }, price: "30.00", stock_status: "instock" },
  ],
};
const address = { address1: "100 Test Street", address2: "", city: "Test City", state: "NY", postcode: "10001", country: "US" };
const bookingListing = {
  id: 200,
  slug: "mobile-audit-booking",
  title: { rendered: "Mobile Audit Booking" },
  content: { rendered: "Synthetic booking profile" },
  booking_timezone: "+00:00",
  meta: { booking_enabled: true, booking_type: "appointment" },
};

test("a product variation reaches the cart, address verification, coupon and local-order screens", async ({ page }, testInfo) => {
  let order;
  const verified = [];
  const user = { id: 42, name: "Mobile Audit", email: "mobile-checkout@example.test" };
  await page.addInitScript((account) => {
    if (location.hostname !== "127.0.0.1") return;
    localStorage.setItem("c767_auth_token", "local-browser-test-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(account));
  }, user);
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user },
    "GET /connect767/v1/account/state": { cartItems: [] },
    "POST /connect767/v1/account/state": {},
    "GET /connect767/v1/shop/products": [product],
    "GET /connect767/v1/shop/categories": product.categories,
    "GET /connect767/v1/checkout/config": {
      stripeEnabled: false,
      paypalEnabled: false,
      usAddressVerification: { required: true, autocomplete: false, regions: ["NY"] },
    },
    "POST /connect767/v1/checkout/coupon": { code: "AUDIT", discount: 5 },
    "POST /connect767/v1/shipping-address/verify": (request) => {
      verified.push(request.postDataJSON().shipping);
      return { status: "verified", address };
    },
    "POST /connect767/v1/checkout/local-dominica": (request) => {
      order = request.postDataJSON();
      return { orderId: 450 };
    },
  });
  await openRoute(page, mockCmsUrl + "/shop", /Island-made\. World-ready\./i);
  await page.getByRole("link", { name: /Mobile Audit Shirt/ }).first().click();
  await expect(page.getByRole("heading", { name: product.name })).toBeVisible();
  await page.getByRole("button", { name: "Gold", exact: true }).click();
  await expect(page.getByRole("button", { name: "Gold", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Add to cart" }).click();
  const cart = page.getByRole("dialog", { name: /cart/i });
  await expect(cart.getByRole("combobox", { name: "Color for Mobile Audit Shirt" })).toHaveValue("412");
  await cart.getByRole("button", { name: "Checkout" }).click();
  await expect(page.getByRole("heading", { name: "Checkout", exact: true })).toBeVisible();

  await page.locator("#shipping-country").selectOption("US");
  await page.locator("#shipping-first-name").fill("Mobile");
  await page.locator("#shipping-last-name").fill("Audit");
  await page.locator("#shipping-address-1").fill(address.address1);
  await page.locator("#shipping-city").fill(address.city);
  await page.locator("#shipping-state").selectOption("NY");
  await page.locator("#shipping-postcode").fill(address.postcode);
  await page.locator("#checkout-email").fill("mobile-checkout@example.test");
  await page.getByRole("button", { name: "Verify address", exact: true }).click();
  await expect(page.getByText("Address verified", { exact: true })).toBeVisible();
  expect(verified).toEqual([address]);

  await page.locator("#checkout-coupon").fill("AUDIT");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("AUDIT applied")).toBeVisible();
  await page.locator("#shipping-country").selectOption("DM");
  const localPickup = page.getByRole("button", { name: "Choose Local Pickup & Pay in Dominica" });
  await expect(localPickup).toBeVisible();
  const bounds = await localPickup.boundingBox();
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth + 1));
  await expectReflow(page, "checkout");
  await capture(page, testInfo, "checkout-local-pickup");
  await localPickup.click();
  await expect(page.getByRole("heading", { name: "Order reserved" })).toBeVisible();
  expect(order).toMatchObject({
    items: [{ slug: product.slug, qty: 1, variationId: 412 }],
    couponCode: "AUDIT",
    shipping: { country: "DM" },
  });
});

test("the booking clock sends an exact afternoon time through the normal form", async ({ page }) => {
  let booking;
  await mockCms(page, {
    "GET /wp/v2/listing": [bookingListing],
    "POST /connect767/v1/listings/mobile-audit-booking/bookings": (request) => {
      booking = request.postDataJSON();
      return { bookingId: 450, paymentRequired: false };
    },
  });
  await openRoute(page, mockCmsUrl + "/listings/mobile-audit-booking", /Mobile Audit Booking/);
  await page.locator("#booking-name").fill("Mobile Audit");
  await page.locator("#booking-email").fill("mobile-booking@example.test");
  await page.locator("#booking-phone").fill("5550100");
  await page.locator("#booking-date").fill("2030-06-12");
  await page.getByRole("button", { name: "Open clock picker" }).click();
  await page.getByLabel("Hour", { exact: true }).selectOption("3");
  await page.getByLabel("Minute", { exact: true }).selectOption("03");
  await page.getByRole("button", { name: "PM", exact: true }).click();
  await page.getByRole("button", { name: "Set time" }).click();
  await page.locator("#booking-notes").fill("Browser test");
  await page.getByRole("button", { name: /Send booking request/i }).click();
  await expect(page.getByRole("heading", { name: "Request sent" })).toBeVisible();
  expect(booking).toMatchObject({ preferredTime: "15:03", preferredDate: "2030-06-12" });
});

test("a signed-in customer can share a public listing profile while booking", async ({ page }) => {
  const user = { id: 42, name: "Booking Customer", email: "booking-customer@example.test" };
  const publicListing = { id: 82, slug: "customer-public-listing", title: "Customer Public Listing", status: "publish" };
  const draftListing = { id: 83, slug: "customer-draft-listing", title: "Customer Draft Listing", status: "draft" };
  let booking;
  await page.addInitScript((account) => {
    if (location.hostname !== "127.0.0.1") return;
    localStorage.setItem("c767_auth_token", "local-browser-test-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(account));
  }, user);
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user },
    "GET /connect767/v1/account/state": {},
    "GET /connect767/v1/listings/mine": [publicListing, draftListing],
    "GET /wp/v2/listing": [bookingListing],
    "POST /connect767/v1/listings/mobile-audit-booking/bookings": (request) => {
      booking = request.postDataJSON();
      return { bookingId: 450, paymentRequired: false, customerProfileShared: true };
    },
  });
  await openRoute(page, mockCmsUrl + "/listings/mobile-audit-booking", /Mobile Audit Booking/);

  const sharing = page.getByLabel("Share your listing profile (optional)");
  await expect(sharing).toHaveValue("");
  await expect(sharing.getByRole("option", { name: draftListing.title })).toHaveCount(0);
  await sharing.selectOption(String(publicListing.id));
  await page.locator("#booking-name").fill(user.name);
  await page.locator("#booking-email").fill(user.email);
  await page.locator("#booking-phone").fill("5550100");
  await page.locator("#booking-date").fill("2030-06-12");
  await page.locator("#booking-time").fill("15:03");
  await page.locator("#booking-notes").fill("Browser profile sharing test");
  await page.getByRole("button", { name: /Send booking request/i }).click();

  await expect(page.getByRole("heading", { name: "Request sent" })).toBeVisible();
  await expect(page.getByText("Your public listing profile was attached to this booking.", { exact: true })).toBeVisible();
  expect(booking).toMatchObject({ clientListingId: publicListing.id });
});

test("the booking time zone and meeting length share a row and reflow on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockCms(page, { "GET /wp/v2/listing": [bookingListing] });
  await openRoute(page, mockCmsUrl + "/listings/mobile-audit-booking", /Mobile Audit Booking/);

  const length = page.getByRole("combobox", { name: "Meeting length" });
  const zone = page.getByRole("combobox", { name: "Booking time zone" });
  await expect(length).toBeVisible();
  await expect(zone).toBeVisible();

  const wideLength = await length.boundingBox();
  const wideZone = await zone.boundingBox();
  expect(Math.abs(wideLength.y - wideZone.y)).toBeLessThanOrEqual(1);
  expect(wideZone.x).toBeGreaterThan(wideLength.x + wideLength.width);

  await page.setViewportSize({ width: 320, height: 740 });
  const narrowLength = await length.boundingBox();
  const narrowZone = await zone.boundingBox();
  expect(narrowZone.y).toBeGreaterThan(narrowLength.y + narrowLength.height);

  await length.selectOption("45");
  await zone.selectOption("America/Dominica");
  await expect(length).toHaveValue("45");
  await expect(zone).toHaveValue("America/Dominica");
  await expect(page.getByText(/Dates and times use America\/Dominica/)).toBeVisible();
  await expectReflow(page, "appointment controls on a narrow viewport");
});
