import { capture, expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

const orderedItem = {
  key: "hosted-checkout-test-shirt",
  slug: "hosted-checkout-test-shirt",
  title: "Hosted Checkout Test Shirt",
  qty: 2,
  price: 25,
  needsShipping: true,
};
const laterProduct = {
  id: 527,
  slug: "hosted-later-cap",
  name: "Browse Later Cap",
  type: "simple",
  price: "18.00",
  stock_status: "instock",
  store_availability: "both",
  images: [{ src: "/favicon.png", width: 256, height: 256 }],
};
const orderId = 714;
const accessToken = "b59bac4a130fdeab6346022e3a8b9d376ac30fd6be44213b704ecf17aa0db664";
const hostedUrl = `https://woo-checkout.example.test/order-pay/${orderId}`;
const checkoutUrl = `${mockCmsUrl}/checkout`;
const returnUrl = `${checkoutUrl}#hosted-order=${orderId}&token=${accessToken}`;

async function setupHostedCheckout(page) {
  const checkoutRequests = [];
  const statusRequests = [];
  const session = { status: "payable", serviceUnavailable: false };

  await page.addInitScript(({ item, origin }) => {
    if (location.origin !== origin || sessionStorage.getItem("hosted-cart-seeded")) return;
    sessionStorage.setItem("hosted-cart-seeded", "1");
    localStorage.setItem("c767_cart_items", JSON.stringify([item]));
  }, { item: orderedItem, origin: mockCmsUrl });

  await mockCms(page, {
    "GET /connect767/v1/checkout/config": {
      stripeEnabled: false,
      paypalEnabled: false,
      deliveryAddressConfirmation: false,
    },
    "GET /connect767/v1/shop/products": [laterProduct],
    "POST /connect767/v1/checkout": (request) => {
      checkoutRequests.push({ authorization: request.headers().authorization, body: request.postDataJSON() });
      return { orderId, accessToken, checkoutUrl: hostedUrl };
    },
  });
  await page.route(`${mockCmsUrl}/wp-json/connect767/v1/checkout/hosted/status`, async (route) => {
    const request = route.request();
    statusRequests.push(request.postDataJSON());
    if (session.serviceUnavailable) {
      return route.fulfill({ status: 503, json: { message: "Temporary fixture outage." } });
    }
    return route.fulfill({ json: {
      orderId,
      status: session.status,
      ...(session.status === "payable" ? { checkoutUrl: hostedUrl } : {}),
    } });
  });
  await page.route(hostedUrl, (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><main><h1>WooCommerce order payment</h1><a href="${returnUrl}">Return to Connect767</a></main></html>`,
  }));

  return { checkoutRequests, statusRequests, session };
}

async function beginGuestPayment(page) {
  await openRoute(page, checkoutUrl, "Checkout");
  await page.getByRole("button", { name: "Continue as Guest", exact: true }).click();
  await page.locator("#shipping-first-name").fill("Avery");
  await page.locator("#shipping-last-name").fill("Miller");
  await page.locator("#shipping-address-1").fill("100 Test Street");
  await page.locator("#shipping-city").fill("Test City");
  await page.locator("#shipping-state").selectOption("NY");
  await page.locator("#shipping-postcode").fill("10001");
  await page.locator("#checkout-email").fill("hosted-checkout@example.test");
  await page.getByRole("button", { name: "Continue to payment", exact: true }).click();
  await expect(page.getByRole("heading", { name: "WooCommerce order payment" })).toBeVisible();
}

test("a guest can return, reload, and resume the same hosted order before canceling", async ({ page }, testInfo) => {
  const { checkoutRequests, statusRequests, session } = await setupHostedCheckout(page);
  await beginGuestPayment(page);
  expect(checkoutRequests).toHaveLength(1);
  expect(checkoutRequests[0].authorization).toBeUndefined();
  expect(checkoutRequests[0].body.items).toMatchObject([{ slug: orderedItem.slug, qty: 2 }]);

  await page.goBack();
  const resume = page.getByRole("link", { name: "Resume payment", exact: true });
  await expect(resume).toBeVisible();
  await expect(resume).toHaveAttribute("href", hostedUrl);
  await expect(page.getByRole("button", { name: "Check payment status", exact: true })).toBeVisible();
  await expectReflow(page, "resuming hosted payment");
  await page.reload();
  await expect(resume).toBeVisible();
  expect(statusRequests.every((body) => body.orderId === orderId && body.accessToken === accessToken)).toBe(true);
  expect(statusRequests.length).toBeGreaterThan(0);
  await capture(page, testInfo, "hosted-checkout-resume");
  await resume.click();
  await expect(page).toHaveURL(hostedUrl);
  expect(checkoutRequests).toHaveLength(1);

  session.status = "closed";
  await page.getByRole("link", { name: "Return to Connect767" }).click();
  await expect(page.getByText(/Hosted Checkout Test Shirt\s*×\s*2/)).toBeVisible();
  await expect(resume).toHaveCount(0);
  await expect(page).toHaveURL(checkoutUrl);
  await page.reload();
  await expect(page.getByText(/Hosted Checkout Test Shirt\s*×\s*2/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue as Guest", exact: true })).toBeVisible();
  await expectReflow(page, "checkout cart after hosted cancellation");
  await capture(page, testInfo, "hosted-checkout-canceled");
  expect(checkoutRequests).toHaveLength(1);
});

test("verified hosted payment removes purchased items once even if a duplicated tab returns", async ({ page }, testInfo) => {
  const { checkoutRequests, statusRequests, session } = await setupHostedCheckout(page);
  await beginGuestPayment(page);

  await openRoute(page, `${mockCmsUrl}/shop/${laterProduct.slug}`, laterProduct.name);
  const pendingSnapshot = await page.evaluate(() => sessionStorage.getItem("c767_hosted_shop_checkout"));
  expect(pendingSnapshot).toBeTruthy();
  await page.getByRole("button", { name: /Add to cart$/ }).click();
  const cart = page.getByRole("dialog", { name: "Cart", exact: true });
  await expect(cart.getByText(orderedItem.title, { exact: true })).toBeVisible();
  await expect(cart.getByText(laterProduct.name, { exact: true })).toBeVisible();
  const shirtQuantity = cart.getByLabel(`Quantity for ${orderedItem.title}`, { exact: true });
  await cart.getByRole("button", { name: `Increase ${orderedItem.title} quantity` }).click();
  await expect(shirtQuantity).toHaveText("3");
  await page.goto(hostedUrl);

  session.serviceUnavailable = true;
  await page.getByRole("link", { name: "Return to Connect767" }).click();
  const retry = page.getByRole("button", { name: "Check payment status", exact: true });
  await expect(retry).toBeEnabled();
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue to payment", exact: true })).toHaveCount(0);
  expect(checkoutRequests).toHaveLength(1);

  session.serviceUnavailable = false;
  session.status = "pending";
  await retry.click();
  await expect(page.getByRole("status").filter({ hasText: "WooCommerce is still processing this order" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Resume payment", exact: true })).toHaveCount(0);
  expect(checkoutRequests).toHaveLength(1);

  session.status = "paid";
  await retry.click();
  await expect(page).toHaveURL(`${checkoutUrl}/thank-you?order=${orderId}`);
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
  await capture(page, testInfo, "hosted-checkout-paid");
  expect(statusRequests.length).toBeGreaterThanOrEqual(3);
  expect(statusRequests.every((body) => body.orderId === orderId && body.accessToken === accessToken)).toBe(true);
  expect(checkoutRequests).toHaveLength(1);

  // A duplicated browser tab can carry a copy of the original session storage.
  await page.evaluate((snapshot) => sessionStorage.setItem("c767_hosted_shop_checkout", snapshot), pendingSnapshot);
  await page.goto(returnUrl);
  await expect(page).toHaveURL(`${checkoutUrl}/thank-you?order=${orderId}`);
  await page.getByRole("button", { name: "Open cart", exact: true }).click();
  await expect(shirtQuantity).toHaveText("1");
  await expect(cart.getByText(laterProduct.name, { exact: true })).toBeVisible();
});

test("a verified receipt opened without the paying cart leaves the current cart intact", async ({ page }) => {
  const { checkoutRequests, statusRequests, session } = await setupHostedCheckout(page);
  session.status = "paid";

  await page.goto(returnUrl);
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
  expect(checkoutRequests).toEqual([]);
  expect(statusRequests).toContainEqual({ orderId, accessToken });
  await page.getByRole("button", { name: "Open cart", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Cart", exact: true }).getByText(orderedItem.title, { exact: true })).toBeVisible();
});
