import { capture, expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

const owner = { id: 42, name: "Listing Owner", email: "owner@example.test", accountType: "business" };

async function signInFixture(page) {
  await page.addInitScript((account) => {
    if (location.hostname !== "127.0.0.1") return;
    localStorage.setItem("c767_auth_token", "listing-draft-fixture-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(account));
  }, owner);
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user: owner },
    "GET /connect767/v1/account/state": {},
    "GET /connect767/v1/account/orders": { orders: [], hasMore: false },
    "GET /connect767/v1/listings/mine": [],
    "GET /connect767/v1/bookings/mine": [],
    "POST /connect767/v1/marketing/events": { recorded: true },
  });
}

test("a guest can save and resume a listing without registering or submitting it", async ({ page }) => {
  const writes = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && /\/connect767\/v1\/(?:auth\/register|listings(?:\/.*)?)$/.test(path)) {
      writes.push(path);
    }
  });
  await mockCms(page, {
    "GET /wp/v2/listing": [],
    "GET /wp/v2/listing_category": [],
    "POST /connect767/v1/marketing/events": { recorded: true },
  });
  const wizard = mockCmsUrl + "/listings/submit";
  await openRoute(page, wizard, /Create your listing/i);
  await page.getByRole("button", { name: "Select Free Listing" }).click();
  const accountPassword = page.locator("#accountPassword");
  const confirmation = page.locator("#accountConfirmPassword");
  const accountName = "Guest Listing Owner";
  const accountEmail = "guest-listing@example.test";
  const listingEmail = "guest-contact@example.test";
  const testPassword = "local-preview-only-567";
  await page.locator("#accountName").fill(accountName);
  await page.locator("#accountEmail").fill(accountEmail);
  await accountPassword.fill(testPassword);
  await confirmation.fill(testPassword);
  await page.locator("#accountTerms").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#businessName").fill("Guest Photo Studio");
  await page.locator("#category").fill("Catering");
  await page.locator("#category-industries-catering").click();
  await page.locator("#priceTier").getByRole("button", { name: "$", exact: true }).click();
  await page.locator("#yearsExperience").fill("5");
  await page.locator("#description").fill("Listing details that must survive a draft resume.");
  await page.locator("#locationCountry").fill("Dominica");
  await page.locator("#locationArea").fill("Roseau");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#contactEmail").fill(listingEmail);
  await page.getByRole("button", { name: "Save & exit" }).click();
  await expect(page).toHaveURL(mockCmsUrl + "/listings");

  const expectPasswordReentry = async () => {
    await expect(page.getByText("Re-enter your password to continue your saved listing.")).toBeVisible();
    await expect(page.locator("#accountName")).toHaveValue(accountName);
    await expect(page.locator("#accountEmail")).toHaveValue(accountEmail);
    await expect(page.locator("#accountTerms")).toBeChecked();
    await expect(accountPassword).toHaveValue("");
    await expect(confirmation).toHaveValue("");
  };
  await openRoute(page, wizard, /Create your listing/i);
  await page.getByRole("link", { name: "Resume Guest Photo Studio" }).click();
  await expectPasswordReentry();
  await page.reload();
  await expectPasswordReentry();
  await accountPassword.fill(testPassword);
  await confirmation.fill(testPassword);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("#contactEmail")).toHaveValue(listingEmail);
  await page.getByRole("main").getByRole("button", { name: /\bBack$/ }).click();
  await expect(page.locator("#businessName")).toHaveValue("Guest Photo Studio");

  const storesPassword = await page.evaluate((password) => new Promise((resolve, reject) => {
    const request = indexedDB.open("c767-listing-drafts");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const rows = database.transaction("drafts").objectStore("drafts").getAll();
      rows.onerror = () => reject(rows.error);
      rows.onsuccess = () => {
        const browserStorage = [...Object.values(localStorage), ...Object.values(sessionStorage)];
        resolve(JSON.stringify([...rows.result, ...browserStorage]).includes(password));
        database.close();
      };
    };
  }), testPassword);
  expect(storesPassword).toBe(false);
  expect(writes).toEqual([]);
});

test("a guest submits listing, business account and booking settings together and can retry a rejected submission", async ({ page }) => {
  const listingPath = "/wp-json/connect767/v1/listings/register";
  const writes = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && /\/connect767\/v1\/(?:auth\/register|listings(?:\/.*)?)$/.test(path)) {
      writes.push(path);
    }
  });
  const newOwner = { ...owner, email: "guest-submit@example.test" };
  const token = "guest-listing-submit-fixture-token";
  const submitted = [];
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user: newOwner },
    "GET /connect767/v1/account/state": {},
    "POST /connect767/v1/account/state": {},
    "POST /connect767/v1/marketing/events": { recorded: true },
  });
  await page.route(mockCmsUrl + listingPath, async (route) => {
    const request = route.request();
    const contentType = request.headers()["content-type"];
    const parts = await new Request(request.url(), {
      method: "POST", headers: { "content-type": contentType }, body: request.postDataBuffer(),
    }).formData();
    submitted.push({
      mimeType: contentType?.split(";")[0],
      authorization: request.headers().authorization,
      fields: Object.fromEntries(parts),
      booking: JSON.parse(parts.get("bookingSettings")),
    });
    if (submitted.length === 1) {
      return route.fulfill({ status: 422, json: { message: "Listing could not be saved. Please try again." } });
    }
    return route.fulfill({ json: { id: 316, status: "publish", slug: "guest-test-listing", token, user: newOwner } });
  });

  await openRoute(page, mockCmsUrl + "/listings/submit?tier=free", /Create your listing/i);
  await page.locator("#accountName").fill(newOwner.name);
  await page.locator("#accountEmail").fill(newOwner.email);
  await page.locator("#accountPassword").fill("fixture-submit-only-567");
  await page.locator("#accountConfirmPassword").fill("fixture-submit-only-567");
  // iOS in-app browsers can restore a checked native control without firing
  // the React change event. The wizard must capture the real DOM state before
  // step 1 unmounts and carry it into the final multipart request.
  await page.locator("#accountTerms").evaluate((checkbox) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked").set.call(checkbox, true);
  });
  await expect(page.locator("#accountTerms")).toBeChecked();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#businessName").fill("Guest Test Listing");
  await page.locator("#category").fill("Catering");
  await page.locator("#category-industries-catering").click();
  await page.locator("#priceTier").getByRole("button", { name: "$", exact: true }).click();
  await page.locator("#yearsExperience").fill("5");
  await page.locator("#description").fill("A complete listing used to test submission.");
  await page.locator("#locationCountry").fill("Dominica");
  await page.locator("#locationArea").fill("Roseau");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#contactEmail").fill("contact-listing@example.test");
  await page.getByRole("button", { name: "Continue" }).click();

  const submit = page.getByRole("button", { name: /^Submit Listing\b/ });
  await expect(submit).toBeVisible();
  expect(writes).toEqual([]);
  await submit.click();
  await expect(page.getByText("Listing could not be saved. Please try again.")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("c767_auth_token"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("c767_auth_user"))).toBeNull();
  await expect(submit).toBeEnabled();

  await submit.click();
  await expect(page.getByRole("heading", { name: "Listing published" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("c767_auth_token"))).toBe(token);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("c767_auth_user")))).toMatchObject(newOwner);
  expect(writes).toEqual([listingPath, listingPath]);
  expect(submitted[1]).toEqual(submitted[0]);
  expect(submitted[0].mimeType).toBe("multipart/form-data");
  expect(submitted[0].authorization).toBeUndefined();
  expect(submitted[0].fields).toMatchObject({
    businessName: "Guest Test Listing",
    email: "contact-listing@example.test",
    registrationName: newOwner.name,
    registrationEmail: newOwner.email,
    registrationAgreed: "1",
    registrationPassword: "fixture-submit-only-567",
  });
  expect(submitted[0].booking).toMatchObject({ enabled: 0, hideContactInfo: 0 });
});

test("business owner resumes a listing, then chooses between two drafts", async ({ page }, testInfo) => {
  await signInFixture(page);
  await openRoute(page, mockCmsUrl + "/dashboard", "Dashboard");

  async function startDraft(title) {
    await page.getByRole("link", { name: "Create Your Listing" }).click();
    await page.getByRole("button", { name: "Select Free Listing" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    const name = page.locator("#businessName");
    await name.fill(title);
    await expect(page).toHaveURL(/\?draft=[0-9a-f-]+$/);
    await expect(page.getByText("Draft saved on this device.")).toBeVisible();
    await page.getByRole("button", { name: "Save & exit" }).click();
    await expect(page.getByRole("heading", { name: "Unfinished listings" })).toBeVisible();
  }

  await startDraft("Roseau Design Studio");
  await page.getByRole("link", { name: "Resume My Listing" }).click();
  await expect(page.locator("#businessName")).toHaveValue("Roseau Design Studio");
  await page.reload();
  await expect(page.locator("#businessName")).toHaveValue("Roseau Design Studio");
  await page.getByRole("button", { name: "Save & exit" }).click();

  await startDraft("Island Harvest Farm");
  const drafts = page.getByRole("region", { name: "Unfinished listings" });
  await expect(drafts.getByRole("link", { name: "Resume Roseau Design Studio" })).toBeVisible();
  await expect(drafts.getByRole("link", { name: "Resume Island Harvest Farm" })).toBeVisible();
  await expect(drafts.getByText("1 of 4 steps complete")).toHaveCount(2);
  await expect(page.getByText("No shop orders linked to your account.")).toBeVisible();
  await expectReflow(page, "draft listing dashboard");
  await capture(page, testInfo, "draft-listing-dashboard");
  await drafts.getByRole("link", { name: "Resume Island Harvest Farm" }).click();
  await expect(page.locator("#businessName")).toHaveValue("Island Harvest Farm");
});

test("listing uploads survive leaving the wizard and reloading the resumed draft", async ({ page }) => {
  await signInFixture(page);
  await openRoute(page, mockCmsUrl + "/listings/submit?tier=free", /Create your listing/i);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#businessName").fill("Photo Studio");
  await page.locator("#category").fill("Catering");
  await page.locator("#category-industries-catering").click();
  await page.locator("#priceTier").getByRole("button", { name: "$", exact: true }).click();
  await page.locator("#yearsExperience").fill("5");
  await page.locator("#description").fill("A sample listing with saved photos.");
  await page.locator("#locationCountry").fill("Dominica");
  await page.locator("#locationArea").fill("Roseau");
  await page.getByRole("button", { name: "Continue" }).click();

  const image = {
    name: "profile.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lY8AAAAASUVORK5CYII=", "base64"),
  };
  const photo = page.locator("[data-form-field]").filter({ has: page.getByText("Profile Photo", { exact: true }) });
  await photo.locator('input[type="file"]').setInputFiles(image);
  await page.getByText("Add photos", { exact: true }).locator("..").locator('input[type="file"]').setInputFiles(image);
  await expect(page.getByAltText("Gallery upload 1")).toHaveAttribute("src", /^blob:/);
  await page.getByRole("button", { name: "Save & exit" }).click();
  await page.getByRole("link", { name: "Resume My Listing" }).click();
  await expect(page.getByRole("heading", { name: "Help customers connect" })).toBeVisible();
  await expect(photo.getByAltText("Position preview")).toHaveAttribute("src", /^blob:/);
  await expect(page.getByAltText("Gallery upload 1")).toHaveAttribute("src", /^blob:/);
  await page.reload();
  await expect(page.getByAltText("Gallery upload 1")).toHaveAttribute("src", /^blob:/);
});
