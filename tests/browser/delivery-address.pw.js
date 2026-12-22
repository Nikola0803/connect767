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
const readyMadeItem = {
  ...physicalItem,
  key: "ready-made-basketball-kit",
  slug: "ready-made-basketball-kit",
  title: "Ready-made basketball kit",
  readyMade: true,
  uniformCategory: "basketball",
  qty: 10,
};

async function openCheckout(page, { items = [physicalItem], signedIn = true, path = "/checkout", roster = [], extras = {}, config, routes }) {
  await page.addInitScript(({ account, items, signedIn, roster, extras }) => {
    if (location.hostname !== "127.0.0.1") return;
    if (signedIn) {
      localStorage.setItem("c767_auth_token", "local-browser-test-token");
      localStorage.setItem("c767_auth_user", JSON.stringify(account));
    }
    localStorage.setItem("c767_cart_items", JSON.stringify(items));
    localStorage.setItem("c767_ready_made_roster", JSON.stringify(roster));
    localStorage.setItem("c767_ready_made_extras", JSON.stringify(extras));
  }, { account, items, signedIn, roster, extras });
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user: account },
    "GET /connect767/v1/account/state": { cartItems: [] },
    "POST /connect767/v1/account/state": {},
    "GET /connect767/v1/checkout/config": config,
    ...routes,
  });
  return openRoute(page, mockCmsUrl + path, "Checkout");
}

async function fillRecipient(page, country) {
  await page.locator("#shipping-country").selectOption(country);
  await page.locator("#shipping-first-name").fill("Avery");
  await page.locator("#shipping-last-name").fill("Miller");
  await page.locator("#checkout-email").fill(account.email);
}

test("Continue as Guest reveals Shop checkout details and focuses the first name", async ({ page }, testInfo) => {
  const main = await openCheckout(page, {
    signedIn: false,
    config: { stripeEnabled: true, paypalEnabled: false, deliveryAddressConfirmation: true },
  });
  const guest = main.getByRole("button", { name: "Continue as Guest", exact: true });
  const signIn = main.getByRole("link", { name: "Sign In", exact: true });
  const details = main.getByRole("button", { name: "Shipping Address", exact: true });
  const firstName = main.locator("#shipping-first-name");
  const payment = main.getByRole("button", { name: "Continue to payment" });
  const status = main.getByRole("status").getByText("Checking out as a guest", { exact: true });

  await expect(guest).toBeVisible();
  await expect(signIn).toHaveAttribute("href", "/auth/login?redirect=%2Fcheckout");
  await expect(main.getByText("Order Total", { exact: true })).toBeVisible();
  await expect(details).toBeHidden();
  await expect(firstName).toBeHidden();
  await expect(payment).toBeHidden();
  await expect(status).toBeHidden();
  await expectReflow(page, "Shop checkout options");
  await capture(page, testInfo, "checkout-guest-options");

  await guest.click();
  await expect(page).toHaveURL(`${mockCmsUrl}/checkout`);
  await expect(guest).toBeHidden();
  await expect(status).toBeVisible();
  await expect(signIn).toHaveAttribute("href", "/auth/login?redirect=%2Fcheckout");
  await expect(details).toHaveAttribute("aria-expanded", "true");
  await expect(firstName).toBeFocused();
  await expect(payment).toBeVisible();
  await expect(payment).toBeDisabled();
  await expect(firstName).toBeInViewport({ ratio: 1 });
  await capture(page, testInfo, "checkout-guest-details");
});

test("guest Shop checkout confirms a Dominica delivery without a postal code before starting card payment", async ({ page }, testInfo) => {
  const cardRequests = [];
  const main = await openCheckout(page, {
    signedIn: false,
    config: { stripeEnabled: true, paypalEnabled: false, deliveryAddressConfirmation: true },
    routes: {
      "POST /connect767/v1/checkout/intent": (request) => {
        cardRequests.push({ authorization: request.headers().authorization, body: request.postDataJSON() });
        // Exercise the intent boundary without loading a Stripe payment widget.
        return { orderId: 451 };
      },
    },
  });

  await expect(main.getByText("Guest checkout", { exact: true })).toBeVisible();
  await expect(main.getByRole("link", { name: "Sign In", exact: true })).toHaveAttribute("href", "/auth/login?redirect=%2Fcheckout");
  await expect(main.getByText("Account required", { exact: true })).toHaveCount(0);
  await main.getByRole("button", { name: "Continue as Guest", exact: true }).click();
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
  const delivery = main.getByRole("radio", { name: "Delivery", exact: true });
  const pickup = main.getByRole("radio", { name: "Local pickup in Dominica" });
  const localPayment = main.getByRole("button", { name: "Reserve order and pay in person" });
  const map = main.getByRole("link", { name: "Open in Google Maps" });

  await expect(addressReview).toBeVisible();
  await expect(addressReview.getByText("Unit 7", { exact: true })).toBeVisible();
  await expect(main.getByText("Needs review", { exact: true })).toBeVisible();
  await expect(payment).toBeDisabled();
  await expect(delivery).toBeChecked();
  await expect(pickup).toBeEnabled();
  await expect(localPayment).toBeHidden();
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

  await pickup.check();
  await expect(localPayment).toBeEnabled();
  await expect(addressReview).toBeHidden();
  await expect(payment).toBeHidden();
  await expectReflow(page, "Dominica pickup choices");
  await main.getByRole("group", { name: "Fulfillment" }).evaluate((element) => element.scrollIntoView({ block: "center" }));
  await capture(page, testInfo, "checkout-dominica-pickup-options");
  await delivery.check();
  await expect(localPayment).toBeHidden();
  await expect(addressReview).toBeVisible();
  await expect(payment).toBeDisabled();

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
  await expect(main.getByText(/Card checkout is unavailable/)).toBeVisible();
  await expect(payment).toBeEnabled();
  expect(cardRequests[0].authorization).toBeUndefined();
  expect(cardRequests[0].body).toMatchObject({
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

test("a guest U.S. Shop order keeps ZIP and address verification before hosted checkout", async ({ page }) => {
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
    signedIn: false,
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
        orderRequests.push({ authorization: request.headers().authorization, body: request.postDataJSON() });
        return { checkoutUrl: mockCmsUrl + "/mock-order-payment" };
      },
    },
  });

  await expect(main.getByText("Guest checkout", { exact: true })).toBeVisible();
  await main.getByRole("button", { name: "Continue as Guest", exact: true }).click();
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
  expect(orderRequests[0].authorization).toBeUndefined();
  expect(orderRequests[0].body).toMatchObject({ shipping: { ...address, phone: "2125550100", addressConfirmed: true } });
});

test("a digital order does not ask the customer to confirm a delivery address", async ({ page }) => {
  const main = await openCheckout(page, {
    items: [{ ...physicalItem, key: "digital-preview", slug: "digital-preview", title: "Digital preview", needsShipping: false }],
    signedIn: false,
    config: { stripeEnabled: true, paypalEnabled: false, deliveryAddressConfirmation: true },
  });
  await main.getByRole("button", { name: "Continue as Guest", exact: true }).click();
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

for (const [cartType, items] of [
  ["ready-made uniform", [readyMadeItem]],
  ["mixed Shop and ready-made uniform", [physicalItem, readyMadeItem]],
]) {
  test(`a ${cartType} cart requires an account at checkout review`, async ({ page }) => {
    const path = "/checkout?step=review";
    const returnQuery = `?redirect=${encodeURIComponent(path)}`;
    const main = await openCheckout(page, {
      signedIn: false,
      path,
      items,
      roster: [{ productKey: readyMadeItem.key, name: "Synthetic player", shirtSize: "L", bottomSize: "M", quantity: readyMadeItem.qty }],
      extras: { fitType: "Men" },
      config: { stripeEnabled: true, paypalEnabled: false },
    });

    const accountNotice = main.getByRole("alert").filter({ hasText: "Account required" });
    await expect(accountNotice).toBeVisible();
    await expect(accountNotice.getByRole("link", { name: "Sign In", exact: true })).toHaveAttribute("href", `/auth/login${returnQuery}`);
    await expect(accountNotice.getByRole("link", { name: "Create Account", exact: true })).toHaveAttribute("href", `/auth/register/buyer${returnQuery}`);
    await expect(main.getByText("Guest checkout", { exact: true })).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Continue as Guest", exact: true })).toHaveCount(0);

    await fillRecipient(page, "DM");
    await page.locator("#shipping-address-1").fill("12 Test Street");
    await page.locator("#shipping-city").fill("Roseau");
    await expect(main.getByRole("button", { name: "Continue to payment" })).toBeDisabled();
    await main.getByRole("radio", { name: "Local pickup in Dominica" }).check();
    await expect(main.getByRole("button", { name: "Reserve order and pay in person" })).toBeDisabled();
  });
}
