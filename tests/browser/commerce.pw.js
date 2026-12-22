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
  store_availability: "both",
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
      return { orderId: 450, status: "on-hold" };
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
  const localPickup = page.getByRole("radio", { name: "Local pickup in Dominica" });
  const reserve = page.getByRole("button", { name: "Reserve order and pay in person" });
  await expect(page.getByRole("radio", { name: "Delivery" })).toBeChecked();
  await expect(reserve).toHaveCount(0);
  await localPickup.check();
  await expect(reserve).toBeVisible();
  expect(order).toBeUndefined();
  const bounds = await reserve.boundingBox();
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth + 1));
  await expectReflow(page, "checkout");
  await capture(page, testInfo, "checkout-local-pickup");
  await reserve.click();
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

test("an owner can switch a paid appointment to Free and save the meeting details", async ({ page }, testInfo) => {
  const user = { id: 42, name: "Listing owner", email: "booking-owner@example.test" };
  const listing = {
    ...bookingListing,
    acf: { category_slug: "consulting-services", location: "Roseau, Dominica", years_experience: 7 },
  };
  const settings = {
    bookingEnabled: true,
    bookingType: "appointment",
    bookingPriceUnit: "appointment",
    bookingPriceCents: 7500,
    bookingRateRules: [{ id: "previous-rate", startDate: "2030-06-12", endDate: "2030-06-14", priceCents: 9000 }],
    bookingDurationMinutes: 45,
    bookingMaxDurationMinutes: 90,
    bookingMeetingUrl: "https://meet.example.test/owner-room",
    bookingMeetingInstructions: "Use the waiting room when you arrive.",
    bookingPayoutMethod: "digital",
    bookingPayoutDigitalProvider: "PayPal",
    bookingPayoutDigitalAccount: "payout-preview@example.test",
    hideContactInfo: true,
    email: user.email,
  };
  let saved;
  await page.addInitScript((account) => {
    if (location.hostname !== "127.0.0.1") return;
    localStorage.setItem("c767_auth_token", "local-browser-test-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(account));
  }, user);
  await mockCms(page, {
    "GET /wp/v2/listing": [listing],
    "GET /connect767/v1/auth/me": { user },
    "GET /connect767/v1/account/state": { cartItems: [] },
    "GET /connect767/v1/listings/mine": [{ id: listing.id, slug: listing.slug, bookingEnabled: true }],
    [`GET /connect767/v1/listings/${listing.id}/booking`]: settings,
    [`POST /connect767/v1/listings/${listing.id}`]: { id: listing.id, status: "publish" },
    [`POST /connect767/v1/listings/${listing.id}/booking`]: (request) => {
      saved = request.postDataJSON();
      return saved;
    },
  });
  await openRoute(page, `${mockCmsUrl}/listings/${listing.slug}/edit?manageBookings=1`);
  const booking = page.locator("#booking-settings");
  const pricing = booking.getByLabel("Meeting pricing");
  const rateInput = booking.locator("#bookingPrice");
  const rateCalendar = booking.getByText("Smart rate calendar", { exact: true });
  const payouts = booking.getByText("Where should we send your payouts?", { exact: true });
  await expect(rateInput).toHaveValue("75.00");
  await expect(rateCalendar).toBeVisible();
  await expect(payouts).toBeVisible();
  await pricing.scrollIntoViewIfNeeded();
  await capture(page, testInfo, "listing-paid-meeting-pricing");

  await pricing.selectOption({ label: "Free" });
  await expect(pricing).toHaveValue("free");
  await expect(rateInput).toBeHidden();
  await expect(rateCalendar).toBeHidden();
  await expect(payouts).toBeHidden();
  await expect(booking.getByText("Owner payouts", { exact: true })).toBeHidden();
  await expect(booking.getByRole("combobox", { name: "Minimum meeting length" })).toHaveValue("45");
  await expect(booking.getByRole("combobox", { name: "Maximum meeting length" })).toHaveValue("90");
  await expect(booking.locator("#bookingMeetingDetails")).toHaveValue(`${settings.bookingMeetingUrl}\n\n${settings.bookingMeetingInstructions}`);
  await expectReflow(page, "free meeting pricing");
  await pricing.scrollIntoViewIfNeeded();
  await capture(page, testInfo, "listing-free-meeting-pricing");

  await page.getByRole("button", { name: /^Continue\b/ }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Changes saved" })).toBeVisible();
  expect(saved).toMatchObject({
    enabled: 1,
    bookingType: "appointment",
    bookingPriceUnit: "free",
    bookingPriceCents: 0,
    bookingRateRules: [],
    bookingDurationMinutes: 45,
    bookingMaxDurationMinutes: 90,
    bookingMeetingUrl: settings.bookingMeetingUrl,
    bookingMeetingInstructions: settings.bookingMeetingInstructions,
    hideContactInfo: 0,
  });
  expect(saved).not.toHaveProperty("bookingPayoutMethod");
  expect(saved).not.toHaveProperty("bookingPayoutDigitalAccount");
});

test("an owner can choose five, six, or a custom maximum meeting length for a consultation", async ({ page }, testInfo) => {
  const user = { id: 42, name: "Preview owner", email: "booking-owner@example.test" };
  const listing = {
    ...bookingListing,
    acf: { category_slug: "consulting-services", location: "Roseau, Dominica", years_experience: 7 },
  };
  const settings = {
    bookingEnabled: true,
    bookingType: "appointment",
    bookingPriceUnit: "free",
    bookingPriceCents: 0,
    bookingDurationMinutes: 30,
    bookingMaxDurationMinutes: 120,
    email: user.email,
  };
  let savedSettings;
  let bookingRequest;
  await page.addInitScript((account) => {
    if (location.hostname !== "127.0.0.1" || !location.pathname.endsWith("/edit")) return;
    localStorage.setItem("c767_auth_token", "local-browser-test-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(account));
  }, user);
  await mockCms(page, {
    "GET /wp/v2/listing": () => [{
      ...listing,
      meta: {
        ...listing.meta,
        booking_type: settings.bookingType,
        booking_price_unit: "free",
        booking_duration_minutes: settings.bookingDurationMinutes,
        booking_max_duration_minutes: settings.bookingMaxDurationMinutes,
      },
    }],
    "GET /connect767/v1/auth/me": { user },
    "GET /connect767/v1/account/state": { cartItems: [] },
    "GET /connect767/v1/listings/mine": [{ id: listing.id, slug: listing.slug, bookingEnabled: true }],
    [`GET /connect767/v1/listings/${listing.id}/booking`]: () => settings,
    [`POST /connect767/v1/listings/${listing.id}`]: { id: listing.id, status: "publish" },
    [`POST /connect767/v1/listings/${listing.id}/booking`]: (request) => {
      savedSettings = request.postDataJSON();
      Object.assign(settings, savedSettings);
      return settings;
    },
    [`POST /connect767/v1/listings/${listing.slug}/bookings`]: (request) => {
      bookingRequest = request.postDataJSON();
      return { bookingId: 451, paymentRequired: false };
    },
  });

  const editUrl = `${mockCmsUrl}/listings/${listing.slug}/edit?manageBookings=1`;
  await openRoute(page, editUrl);
  const booking = page.locator("#booking-settings");
  const maximum = booking.getByRole("combobox", { name: "Maximum meeting length" });
  const custom = booking.getByLabel("Custom maximum (minutes)");
  const bookingType = booking.getByRole("combobox", { name: "Booking type" });
  await bookingType.selectOption({ label: "Consultation" });
  await expect(maximum).toHaveValue("120");
  await maximum.selectOption({ label: "5 hours" });
  await expect(maximum).toHaveValue("300");
  await maximum.scrollIntoViewIfNeeded();
  await capture(page, testInfo, "listing-five-hour-maximum");
  await maximum.selectOption({ label: "6 hours" });
  await expect(maximum).toHaveValue("360");
  await expect(custom).toBeHidden();
  await maximum.scrollIntoViewIfNeeded();
  await capture(page, testInfo, "listing-six-hour-maximum");

  await maximum.selectOption({ label: "Custom" });
  const continueButton = page.getByRole("button", { name: /^Continue\b/ });
  await custom.fill("1441");
  await continueButton.click();
  await expect(custom).toHaveAttribute("aria-invalid", "true");
  await expect(booking.getByText("Enter a whole number from 30 to 1,440 minutes.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeHidden();
  await custom.fill("327");
  await expect(custom).toHaveValue("327");
  await expectReflow(page, "custom maximum meeting length");
  await custom.scrollIntoViewIfNeeded();
  await capture(page, testInfo, "listing-custom-maximum-meeting-length");
  await continueButton.click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Changes saved" })).toBeVisible();
  expect(savedSettings).toMatchObject({ bookingType: "consultation", bookingDurationMinutes: 30, bookingMaxDurationMinutes: 327 });

  await openRoute(page, editUrl);
  await expect(bookingType).toHaveValue("consultation");
  await expect(maximum.locator("option:checked")).toHaveText("Custom");
  await expect(custom).toHaveValue("327");
  await page.evaluate(() => {
    localStorage.removeItem("c767_auth_token");
    localStorage.removeItem("c767_auth_user");
  });
  await openRoute(page, `${mockCmsUrl}/listings/${listing.slug}`, /Mobile Audit Booking/);
  await expect(page.getByRole("heading", { name: "Book a consultation" })).toBeVisible();
  const availableLengths = page.getByRole("combobox", { name: "Meeting length" });
  await expect(availableLengths).toBeVisible();
  const values = await availableLengths.locator("option").evaluateAll((options) => options.map((option) => Number(option.value)));
  expect(values.slice(-3)).toEqual([300, 315, 327]);
  await availableLengths.selectOption({ label: "5 hr 27 min" });
  await availableLengths.scrollIntoViewIfNeeded();
  await capture(page, testInfo, "visitor-custom-meeting-length");
  await page.locator("#booking-name").fill("Sample visitor");
  await page.locator("#booking-email").fill("sample-visitor@example.test");
  await page.locator("#booking-phone").fill("5550100");
  await page.locator("#booking-date").fill("2030-06-12");
  await page.locator("#booking-time").fill("14:00");
  await page.locator("#booking-notes").fill("Preview request");
  await page.getByRole("button", { name: /Send booking request/i }).click();
  await expect(page.getByRole("heading", { name: "Request sent" })).toBeVisible();
  expect(bookingRequest).toMatchObject({ bookingType: "consultation", durationMinutes: 327, quotedAmountCents: 0 });

  await openRoute(page, editUrl);
  await expect(custom).toHaveValue("327");
  await custom.fill("1441");
  await booking.getByRole("checkbox", { name: /Accept bookings and appointments/ }).uncheck();
  await expect(custom).toBeHidden();
  await continueButton.click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Changes saved" })).toBeVisible();
  expect(savedSettings).toMatchObject({ enabled: 0, bookingMaxDurationMinutes: 327 });
});

for (const mustChooseProfile of [false, true]) {
  const scenario = mustChooseProfile ? "requires a choice among public listings" : "automatically shares the only public listing";
  test(`booking profile sharing ${scenario}`, async ({ page }) => {
    const user = { id: 42, name: "Booking Customer", email: "booking-customer@example.test" };
    const publicListing = {
      id: 82, slug: "customer-public-listing", title: "Customer Public Listing", status: "publish", bookingProfileShareable: true,
    };
    const otherPublicListing = {
      id: 84, slug: "other-public-listing", title: "Other Public Listing", status: "publish", bookingProfileShareable: true,
    };
    const draftListing = {
      id: 83, slug: "customer-draft-listing", title: "Customer Draft Listing", status: "draft", bookingProfileShareable: false,
    };
    const privateListing = {
      id: 85, slug: "protected-listing", title: "Protected Listing", status: "publish", bookingProfileShareable: false,
    };
    const eligibleListings = mustChooseProfile ? [publicListing, otherPublicListing] : [publicListing];
    let booking;
    await page.addInitScript((account) => {
      if (location.hostname !== "127.0.0.1") return;
      localStorage.setItem("c767_auth_token", "local-browser-test-token");
      localStorage.setItem("c767_auth_user", JSON.stringify(account));
    }, user);
    await mockCms(page, {
      "GET /connect767/v1/auth/me": { user },
      "GET /connect767/v1/account/state": {},
      "GET /connect767/v1/listings/mine": [...eligibleListings, draftListing, privateListing],
      "GET /wp/v2/listing": [bookingListing],
      "POST /connect767/v1/listings/mobile-audit-booking/bookings": (request) => {
        booking = request.postDataJSON();
        return { bookingId: 450, paymentRequired: false, customerProfileShared: true };
      },
    });
    await openRoute(page, mockCmsUrl + "/listings/mobile-audit-booking", /Mobile Audit Booking/);

    const sharing = page.getByRole("combobox", { name: "Share your listing profile", exact: true });
    if (mustChooseProfile) {
      await expect(sharing).toHaveValue("");
      await expect(sharing.getByRole("option", { name: "Select a profile", exact: true })).toHaveCount(1);
      await expect(sharing.getByRole("option", { name: draftListing.title })).toHaveCount(0);
      await expect(sharing.getByRole("option", { name: privateListing.title })).toHaveCount(0);
    } else {
      await expect(page.getByText(publicListing.title, { exact: true })).toBeVisible();
      await expect(sharing).toHaveCount(0);
    }
    await page.locator("#booking-name").fill(user.name);
    await page.locator("#booking-email").fill(user.email);
    await page.locator("#booking-phone").fill("5550100");
    await page.locator("#booking-date").fill("2030-06-12");
    await page.locator("#booking-time").fill("15:03");
    await page.locator("#booking-notes").fill("Browser profile sharing test");
    const submit = page.getByRole("button", { name: /Send booking request/i });

    if (mustChooseProfile) {
      await submit.click();
      await expect(page.getByText("Choose a public listing profile to share.", { exact: true })).toBeVisible();
      await expect(sharing).toHaveAttribute("aria-invalid", "true");
      await expect(sharing).toBeFocused();
      expect(booking).toBeUndefined();
      await sharing.selectOption(String(otherPublicListing.id));
    }
    await submit.click();

    await expect(page.getByRole("heading", { name: "Request sent" })).toBeVisible();
    await expect(page.getByText("Your public listing profile was attached to this booking.", { exact: true })).toBeVisible();
    expect(booking).toMatchObject({
      clientListingId: mustChooseProfile ? otherPublicListing.id : publicListing.id,
    });
  });
}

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
