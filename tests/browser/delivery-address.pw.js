import { capture, expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

const account = { id: 67, name: "Delivery Preview", email: "checkout-preview@example.test" };
const physicalItem = {
  key: "delivery-preview-shirt",
  slug: "delivery-preview-shirt",
  title: "Connect767 Classic Tee",
  qty: 1,
  price: 25,
  needsShipping: true,
};

async function openCheckout(page, { item = physicalItem, config, routes }) {
  await page.addInitScript(({ account, item }) => {
    if (location.hostname !== "127.0.0.1") return;
    localStorage.setItem("c767_auth_token", "local-browser-test-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(account));
    localStorage.setItem("c767_cart_items", JSON.stringify([item]));
  }, { account, item });
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user: account },
    "GET /connect767/v1/account/state": { cartItems: [] },
    "POST /connect767/v1/account/state": {},
    "GET /connect767/v1/checkout/config": config,
    ...routes,
  });
  return openRoute(page, mockCmsUrl + "/checkout", "Checkout");
}

async function fillRecipient(page, country) {
  await page.locator("#shipping-country").selectOption(country);
  await page.locator("#shipping-first-name").fill("Avery");
  await page.locator("#shipping-last-name").fill("Miller");
  await page.locator("#checkout-email").fill(account.email);
}

test("Dominica delivery works without a postal code and invalidates confirmation after edits", async ({ page }, testInfo) => {
  const cardRequests = [];
  const main = await openCheckout(page, {
    config: { stripeEnabled: true, paypalEnabled: false, deliveryAddressConfirmation: true },
    routes: {
      "POST /connect767/v1/checkout/intent": (request) => {
        cardRequests.push(request.postDataJSON());
        // Exercise the intent boundary without loading a Stripe payment widget.
        return { orderId: 451 };
      },
    },
  });

  await fillRecipient(page, "DM");
  const street = "12 Market Lane & Test Square";
  await page.locator("#shipping-address-1").fill(street);
  await page.locator("#shipping-address-2").fill("Unit 7");
  await page.locator("#shipping-city").fill("Roseau");
  await page.locator("#shipping-state").fill("Saint George");
  await page.locator("#shipping-phone").fill("7675550100");
  await page.locator("#shipping-landmark").fill("Across from the library");
  await page.locator("#shipping-delivery-instructions").fill("Please use the green side gate.");
  await expect(page.locator("#shipping-postcode")).toHaveCount(0);

  const addressReview = main.getByRole("region", { name: "Review delivery address" });
  const payment = main.getByRole("button", { name: "Continue to payment" });
  const confirm = main.getByRole("button", { name: "Confirm delivery address" });
  const pickup = main.getByRole("button", { name: "Choose Local Pickup & Pay in Dominica" });
  const map = main.getByRole("link", { name: "Open in Google Maps" });

  await expect(addressReview).toBeVisible();
  await expect(addressReview.getByText("Unit 7", { exact: true })).toBeVisible();
  await expect(main.getByText("Needs review", { exact: true })).toBeVisible();
  await expect(payment).toBeDisabled();
  await expect(pickup).toBeEnabled();
  await expect(confirm).toBeEnabled();
  expect(cardRequests).toHaveLength(0);
  const mapUrl = new URL(await map.getAttribute("href"));
  expect(mapUrl.origin + mapUrl.pathname).toMatch(/^https:\/\/(?:www\.)?google\.com\/maps\/search\/?$/);
  expect(mapUrl.searchParams.get("api")).toBe("1");
  expect(mapUrl.searchParams.get("query")).toBe(`${street}, Roseau, Saint George, Dominica`);
  expect(mapUrl.href).toContain("%26");
  await expectReflow(page, "Dominica delivery confirmation");
  await addressReview.scrollIntoViewIfNeeded();
  await capture(page, testInfo, "checkout-delivery-review");

  await confirm.click();
  await expect(main.getByText("Customer confirmed", { exact: true })).toBeVisible();
  await expect(payment).toBeEnabled();
  expect(cardRequests).toHaveLength(0);
  await addressReview.scrollIntoViewIfNeeded();
  await capture(page, testInfo, "checkout-delivery-confirmed");

  await page.locator("#shipping-address-1").fill("14 Market Lane");
  await expect(main.getByText("Needs review", { exact: true })).toBeVisible();
  await expect(payment).toBeDisabled();
  expect(cardRequests).toHaveLength(0);
  expect(new URL(await map.getAttribute("href")).searchParams.get("query")).toContain("14 Market Lane");

  await confirm.click();
  await payment.click();
  await expect.poll(() => cardRequests.length).toBe(1);
  expect(cardRequests[0]).toMatchObject({
    items: [{ slug: physicalItem.slug, qty: 1 }],
    shipping: {
      address1: "14 Market Lane",
      address2: "Unit 7",
      addressConfirmed: true,
      country: "DM",
      postcode: "",
      phone: "7675550100",
      landmark: "Across from the library",
      deliveryInstructions: "Please use the green side gate.",
    },
  });
});

test("a physical U.S. order keeps its required ZIP and address verification before hosted checkout", async ({ page }) => {
  const address = {
    address1: "100 Test Street",
    address2: "",
    city: "Test City",
    state: "NY",
    postcode: "10001",
    country: "US",
  };
  const orderRequests = [];
  const verified = [];
  const main = await openCheckout(page, {
    config: {
      stripeEnabled: false,
      paypalEnabled: false,
      deliveryAddressConfirmation: true,
      usAddressVerification: { required: true, autocomplete: false, regions: ["NY"] },
    },
    routes: {
      "POST /connect767/v1/shipping-address/verify": (request) => {
        verified.push(request.postDataJSON().shipping);
        return { status: "verified", address };
      },
      "POST /connect767/v1/checkout": (request) => {
        orderRequests.push(request.postDataJSON());
        return { checkoutUrl: mockCmsUrl + "/mock-order-payment" };
      },
    },
  });

  await fillRecipient(page, "US");
  await page.locator("#shipping-address-1").fill(address.address1);
  await page.locator("#shipping-city").fill(address.city);
  await page.locator("#shipping-state").selectOption(address.state);
  await page.locator("#shipping-phone").fill("2125550100");
  await expect(page.locator("#shipping-postcode")).toHaveAttribute("required");
  const payment = main.getByRole("button", { name: "Continue to payment" });
  await expect(payment).toBeDisabled();
  await page.locator("#shipping-postcode").fill(address.postcode);
  await main.getByRole("button", { name: "Verify address", exact: true }).click();
  await expect(main.getByText("Address verified", { exact: true })).toBeVisible();
  expect(verified).toEqual([address]);
  await expect(payment).toBeDisabled();
  expect(orderRequests).toHaveLength(0);

  await main.getByRole("button", { name: "Confirm delivery address" }).click();
  await expect(main.getByText("Customer confirmed", { exact: true })).toBeVisible();
  await expect(payment).toBeEnabled();
  await payment.click();
  await expect.poll(() => orderRequests.length).toBe(1);
  expect(orderRequests[0]).toMatchObject({ shipping: { ...address, phone: "2125550100", addressConfirmed: true } });
});

test("a digital order does not ask the customer to confirm a delivery address", async ({ page }) => {
  const main = await openCheckout(page, {
    item: { ...physicalItem, key: "digital-preview", slug: "digital-preview", title: "Digital preview", needsShipping: false },
    config: { stripeEnabled: true, paypalEnabled: false, deliveryAddressConfirmation: true },
  });
  await fillRecipient(page, "US");
  await expect(main.getByRole("button", { name: "Continue to payment" })).toBeEnabled();
  await expect(main.getByRole("heading", { name: "Review delivery address" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Confirm delivery address" })).toHaveCount(0);
});

test("physical checkout remains usable without delivery confirmation on an older CMS", async ({ page }) => {
  const orderRequests = [];
  const main = await openCheckout(page, {
    config: { stripeEnabled: false, paypalEnabled: false },
    routes: {
      "POST /connect767/v1/checkout": (request) => {
        orderRequests.push(request.postDataJSON());
        return { checkoutUrl: mockCmsUrl + "/mock-order-payment" };
      },
    },
  });

  await fillRecipient(page, "DM");
  await page.locator("#shipping-address-1").fill("12 Test Street");
  await page.locator("#shipping-city").fill("Roseau");
  await expect(main.getByRole("region", { name: "Review delivery address" })).toHaveCount(0);
  await expect(page.locator("#shipping-landmark")).toHaveCount(0);
  await expect(page.locator("#shipping-delivery-instructions")).toHaveCount(0);
  await main.getByRole("button", { name: "Continue to payment" }).click();

  await expect.poll(() => orderRequests.length).toBe(1);
  expect(orderRequests[0].shipping).toMatchObject({ country: "DM", phone: "" });
  expect(orderRequests[0].shipping).not.toHaveProperty("addressConfirmed");
});
