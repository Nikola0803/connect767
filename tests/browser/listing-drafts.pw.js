import { capture, expect, expectReflow, isolatedRoute, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

const owner = { id: 42, name: "Listing Owner", email: "owner@example.test", accountType: "business" };
const draftPath = "/wp-json/connect767/v1/listings/draft";
const syncFailureNotice = "Draft saved on this device. Account sync failed. Resume the draft to try again.";

async function signInFixture(page, listingRoutes = {}) {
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
    ...listingRoutes,
  });
}

async function disableDraftSync(page) {
  await page.route(mockCmsUrl + draftPath + "**", (route) => route.fulfill({
    status: 404,
    json: { code: "rest_no_route", message: "No route was found matching the URL and request method." },
  }));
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
  await page.locator("#description").fill("We photograph menus for local caterers. Our team also takes staff portraits.");
  await page.locator("#locationCountry").fill("Dominica");
  await page.getByRole("option", { name: "Dominica", exact: true }).click();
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
  await expect(page.locator("#locationCountry")).toHaveValue("Dominica");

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
  const description = page.getByRole("textbox", { name: "Description of Goods or Services offered" });
  await description.fill("We prepare meals for local events.");
  await page.locator("#locationCountry").fill("St.Maarten");
  await page.getByRole("option", { name: "Sint Maarten Dutch part" }).click();
  await page.locator("#locationArea").fill("Philipsburg");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Write at least two complete sentences." })).toBeVisible();
  await expect(description).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#contactEmail")).toHaveCount(0);

  await description.fill("We prepare meals for local events. Our team also caters private celebrations.");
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
    location: "Philipsburg, Sint Maarten",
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
  await disableDraftSync(page);
  await openRoute(page, mockCmsUrl + "/dashboard", "Dashboard");

  async function startDraft(title) {
    await page.getByRole("link", { name: "Create Your Listing" }).click();
    await page.getByRole("button", { name: "Select Free Listing" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    const name = page.locator("#businessName");
    await name.fill(title);
    await expect(page).toHaveURL(/\?draft=[0-9a-f-]+$/);
    await page.getByRole("button", { name: "Save & exit" }).click();
    await expect(page).toHaveURL(mockCmsUrl + "/dashboard");
    await expect(page.getByText(syncFailureNotice)).toBeVisible();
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
  await disableDraftSync(page);
  await openRoute(page, mockCmsUrl + "/listings/submit?tier=free", /Create your listing/i);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#businessName").fill("Photo Studio");
  await page.locator("#category").fill("Catering");
  await page.locator("#category-industries-catering").click();
  await page.locator("#priceTier").getByRole("button", { name: "$", exact: true }).click();
  await page.locator("#yearsExperience").fill("5");
  await page.locator("#description").fill("We photograph local kitchens. We also take pictures of their menus.");
  await page.locator("#locationCountry").fill("Dominica");
  await page.getByRole("option", { name: "Dominica", exact: true }).click();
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
  await expect(page).toHaveURL(mockCmsUrl + "/dashboard");
  await expect(page.getByText(syncFailureNotice)).toBeVisible();
  await page.getByRole("link", { name: "Resume My Listing" }).click();
  await expect(page.getByRole("heading", { name: "Help customers connect" })).toBeVisible();
  await expect(photo.getByAltText("Position preview")).toHaveAttribute("src", /^blob:/);
  await expect(page.getByAltText("Gallery upload 1")).toHaveAttribute("src", /^blob:/);
  await page.reload();
  await expect(page.getByAltText("Gallery upload 1")).toHaveAttribute("src", /^blob:/);
});

test("a synced listing draft appears once and can be resumed in a fresh browser", async ({ page, browser }) => {
  const draftId = 316;
  const title = "Roseau Design Studio";
  let savedDraft;
  const listingRoutes = {
    "GET /connect767/v1/listings/draft": () => ({ draft: savedDraft || null }),
    "POST /connect767/v1/listings/draft": async (request) => {
      const contentType = request.headers()["content-type"];
      let snapshot;
      if (contentType.startsWith("multipart/form-data")) {
        const parts = await new Request(request.url(), {
          method: "POST", headers: { "content-type": contentType }, body: request.postDataBuffer(),
        }).formData();
        snapshot = { ...Object.fromEntries(parts), step: Number(parts.get("step")), form: JSON.parse(parts.get("form")) };
      } else {
        snapshot = request.postDataJSON();
      }
      expect(Number(snapshot.baseRevision)).toBe(savedDraft?.revision || 0);
      savedDraft = acceptedDraft(snapshot, draftId);
      return savedDraft;
    },
    "GET /connect767/v1/listings/mine": () => savedDraft ? [{
      id: draftId, title: savedDraft.form.businessName, status: "draft", draftStage: "details", draftStep: savedDraft.step,
      clientDraftId: savedDraft.clientDraftId, revision: savedDraft.revision,
    }] : [],
    [`POST /connect767/v1/listings/${draftId}/resume`]: () => savedDraft,
    [`GET /connect767/v1/listings/${draftId}/booking`]: {},
  };
  await signInFixture(page, listingRoutes);
  await openRoute(page, mockCmsUrl + "/listings/submit?tier=free", /Create your listing/i);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#businessName").fill(title);

  const uploadSave = page.waitForResponse((response) => response.url() === mockCmsUrl + draftPath
    && response.request().headers()["content-type"]?.startsWith("multipart/form-data"));
  await page.getByRole("button", { name: "Save & exit" }).click();
  expect((await uploadSave).status()).toBe(200);
  await expect(page).toHaveURL(mockCmsUrl + "/dashboard");
  await expect(page.getByText(syncFailureNotice)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Resume My Listing" })).toHaveAttribute("href", /\?(?:draft=|savedDraft=316)/);
  await expect(page.getByRole("link", { name: `Resume ${title}` })).toHaveCount(1);

  const secondBrowser = await browser.newContext({ serviceWorkers: "block" });
  try {
    await secondBrowser.route("**/*", isolatedRoute);
    const freshPage = await secondBrowser.newPage();
    await signInFixture(freshPage, listingRoutes);
    await openRoute(freshPage, mockCmsUrl + "/dashboard", "Dashboard");
    const resume = freshPage.getByRole("link", { name: `Resume ${title}` });
    await expect(resume).toHaveAttribute("href", `/listings/submit?savedDraft=${draftId}`);
    await resume.click();
    await expect(freshPage.locator("#businessName")).toHaveValue(title);
    const canonical = savedDraft.clientDraftId;
    await freshPage.locator("#businessName").fill("New account version");
    await expect.poll(() => savedDraft.form.businessName).toBe("New account version");
    expect(savedDraft.clientDraftId).toBe(canonical);
  } finally {
    await secondBrowser.close();
  }
});

function acceptedDraft(snapshot, id = 316) {
  return {
    id, status: "draft", stage: "details", step: snapshot.step, form: snapshot.form,
    clientDraftId: snapshot.clientDraftId, operationId: snapshot.operationId,
    revision: Number(snapshot.baseRevision) + 1,
  };
}

async function startMemberDraft(page, routes = {}) {
  await signInFixture(page, {
    "GET /connect767/v1/listings/draft": { draft: null },
    ...routes,
  });
  await openRoute(page, mockCmsUrl + "/listings/submit?tier=free", /Create your listing/i);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#businessName").fill("Original");
}

test("a stale write pauses at 409 until the owner resolves the competing field", async ({ page }) => {
  let server;
  const revisions = [];
  await startMemberDraft(page, {
    "POST /connect767/v1/listings/draft": (request) => {
      const snapshot = request.postDataJSON();
      revisions.push(snapshot.baseRevision);
      server = acceptedDraft(snapshot);
      return server;
    },
    "POST /connect767/v1/listings/316/resume": () => server,
  });
  await expect(page.getByText(/Draft successfully synchronized/)).toBeVisible();
  const before = server.revision;
  server = { ...server, revision: before + 1, form: { ...server.form, businessName: "Other device" } };
  const stale = async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    expect(route.request().postDataJSON().baseRevision).toBe(before);
    await route.fulfill({ status: 409, json: { code: "c767_draft_conflict", data: { current: server } } });
  };
  await page.route(mockCmsUrl + draftPath, stale);
  await page.locator("#businessName").fill("On this device");
  await expect(page.getByText("Newer changes found on another device")).toBeVisible();
  const panel = page.getByRole("region", { name: "Newer changes found on another device" });
  await expect(panel).toContainText("Other device");
  await expect(panel).toContainText("On this device");
  await expect(page.getByRole("button", { name: "Save & exit" })).toBeDisabled();
  await expectReflow(page, "conflict resolution");
  await page.unroute(mockCmsUrl + draftPath, stale);
  await page.reload();
  await expect(page.getByText("Newer changes found on another device")).toBeVisible();
  await page.getByRole("button", { name: "Keep my changes" }).click();
  await page.getByRole("button", { name: "Apply choices" }).click();
  await expect.poll(() => server.form.businessName).toBe("On this device");
  expect(revisions.at(-1)).toBe(before + 1);
});

test("reconnection after browser restart reconciles a newer server edit with independent offline changes", async ({ page, browser }) => {
  let server;
  const routes = {
    "POST /connect767/v1/listings/draft": (request) => {
      const snapshot = request.postDataJSON();
      expect(snapshot.baseRevision).toBe(server?.revision || 0);
      server = acceptedDraft(snapshot);
      return server;
    },
    "POST /connect767/v1/listings/316/resume": () => server,
  };
  await startMemberDraft(page, routes);
  await expect(page.getByText(/Draft successfully synchronized/)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await page.locator("#description").fill("Offline changes");
  await expect(page.getByText(/Offline — changes saved/)).toBeVisible();
  server = { ...server, revision: server.revision + 1, form: { ...server.form, businessName: "Updated by desktop" } };
  const url = page.url();
  const viewport = page.viewportSize();
  const storageState = await page.context().storageState({ indexedDB: true });
  await page.close();
  // Only persisted browser data crosses the restart boundary. No JS memory,
  // pending promises, session storage or old network handlers are reused.
  const restarted = await browser.newContext({ serviceWorkers: "block", storageState, viewport });
  try {
    await restarted.route("**/*", isolatedRoute);
    await restarted.addInitScript(() => Object.defineProperty(navigator, "onLine", { value: false, configurable: true }));
    const resumed = await restarted.newPage();
    await signInFixture(resumed, routes);
    await openRoute(resumed, url, /Tell us about your listing/i);
    await expect(resumed.locator("#description")).toHaveValue("Offline changes");
    await expect(resumed.getByText(/Offline — changes saved/)).toBeVisible();
    await resumed.evaluate(() => {
      delete navigator.onLine;
      window.dispatchEvent(new Event("online"));
    });
    await expect(resumed.locator("#businessName")).toHaveValue("Updated by desktop");
    await expect.poll(() => server.form.description).toBe("Offline changes");
    expect(server.form.businessName).toBe("Updated by desktop");
  } finally {
    await restarted.close();
  }
});

test("a synchronized editor follows a newer account step without saving its stale navigation", async ({ page }) => {
  let writes = 0;
  let server = {
    id: 316, status: "draft", stage: "details", revision: 8, step: 2, clientDraftId: "a".repeat(32),
    form: {
      businessName: "Roseau Catering", description: "We cater community events. We offer menus for all group sizes.",
      category: "catering", tier: "free", email: owner.email, location: "Roseau, Dominica",
      locationArea: "Roseau", locationCountry: "Dominica", yearsExperience: "3", priceTier: "$",
    },
  };
  await signInFixture(page, {
    "POST /connect767/v1/listings/316/resume": () => server,
    "POST /connect767/v1/listings/draft": (request) => {
      writes++;
      const snapshot = request.postDataJSON();
      server = acceptedDraft({ ...snapshot, form: { ...server.form, ...snapshot.form } });
      return server;
    },
  });
  await openRoute(page, mockCmsUrl + "/listings/submit?savedDraft=316", /Tell us about your listing/i);
  await expect(page.getByText(/Draft successfully synchronized/)).toBeVisible();
  server = { ...server, revision: 9, step: 3 };
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("heading", { name: "Help customers connect" })).toBeVisible();
  await expect(page.getByText(/Draft successfully synchronized/)).toBeVisible();
  await expect.poll(() => server.step).toBe(3);
  expect(writes).toBe(0);
});

test("a delayed acknowledgement cannot mark newer edits as saved or overwrite them", async ({ page }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const sent = [];
  await startMemberDraft(page, {
    "POST /connect767/v1/listings/draft": async (request) => {
      const snapshot = request.postDataJSON();
      sent.push(snapshot);
      if (!snapshot.baseRevision) await gate;
      return acceptedDraft(snapshot);
    },
  });
  await expect.poll(() => sent.length).toBe(1);
  await page.locator("#businessName").fill("Changed while saving");
  await expect(page.getByText(/Draft successfully synchronized/)).toHaveCount(0);
  release();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ baseRevision: 1, listingId: 316, form: { businessName: "Changed while saving" } });
  await expect(page.locator("#businessName")).toHaveValue("Changed while saving");
});

test("switching accounts cancels a pending draft and does not expose its data", async ({ page }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const sent = [];
  await startMemberDraft(page, {
    "POST /connect767/v1/listings/draft": async (request) => {
      sent.push(request.headers().authorization);
      await gate;
      return acceptedDraft(request.postDataJSON());
    },
  });
  await expect.poll(() => sent.length).toBe(1);
  await page.locator("#businessName").fill("Confidential name");
  await page.evaluate(() => {
    localStorage.setItem("c767_auth_token", "other-account-token");
    localStorage.setItem("c767_auth_user", JSON.stringify({ id: 55, name: "Another owner", email: "other@example.test" }));
    window.dispatchEvent(new CustomEvent("c767-auth-changed"));
  });
  await expect(page.locator("#businessName")).toHaveCount(0);
  release();
  await expect(page.getByText(/Draft successfully synchronized/)).toHaveCount(0);
  expect(sent).toEqual(["Bearer listing-draft-fixture-token"]);
});

test("browser storage failures are reported without claiming device recovery", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("c767-listing-draft")) throw new DOMException("Quota exhausted", "QuotaExceededError");
      return set.call(this, key, value);
    };
  });
  await startMemberDraft(page);
  await expect(page.getByText(/Draft could not be saved on this device/)).toBeVisible();
  await page.getByRole("button", { name: "Save & exit" }).click();
  await expect(page.getByRole("button", { name: "Save & exit" })).toBeEnabled();
  await expect(page.locator("#businessName")).toHaveValue("Original");
});

test("an invalid draft acknowledgement cannot display a successful sync", async ({ page }) => {
  await startMemberDraft(page, {
    "POST /connect767/v1/listings/draft": (request) => ({
      ...acceptedDraft(request.postDataJSON()), operationId: "wrong-operation",
    }),
  });
  await expect(page.getByText(/Account synchronization failed/)).toBeVisible();
  await expect(page.getByText(/Draft successfully synchronized/)).toHaveCount(0);
  await expect(page.locator("#businessName")).toHaveValue("Original");
});

async function finishMemberDetails(page) {
  await page.locator("#category").fill("Catering");
  await page.locator("#category-industries-catering").click();
  await page.locator("#priceTier").getByRole("button", { name: "$", exact: true }).click();
  await page.locator("#yearsExperience").fill("5");
  await page.locator("#description").fill("We cater public events. We prepare menus for private parties.");
  await page.locator("#locationCountry").fill("Dominica");
  await page.getByRole("option", { name: "Dominica", exact: true }).click();
  await page.locator("#locationArea").fill("Roseau");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#contactEmail").fill(owner.email);
}

test("an older CMS booking failure retains its listing ID and a retry completes only that listing", async ({ page }) => {
  let creates = 0;
  let updates = 0;
  let bookings = 0;
  await startMemberDraft(page, {
    "POST /connect767/v1/listings": () => {
      creates++;
      return { id: 316, status: "draft" };
    },
    "POST /connect767/v1/listings/316": () => {
      updates++;
      return { id: 316, status: "draft" };
    },
  });
  await disableDraftSync(page);
  await page.route(mockCmsUrl + "/wp-json/connect767/v1/listings/316/booking", (route) => {
    bookings++;
    return bookings === 1 ? route.fulfill({ status: 503, json: { message: "Booking setup interrupted" } })
      : route.fulfill({ json: { listingStatus: "publish" } });
  });
  await finishMemberDetails(page);
  await page.getByRole("button", { name: "Continue" }).click();
  const submit = page.getByRole("button", { name: /^Submit Listing\b/ });
  await submit.click();
  await expect(page.getByText(/Booking setup interrupted/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Listing details and photos already submitted/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Select Classified" })).toHaveCount(0);
  await submit.click();
  await expect(page.getByRole("heading", { name: "Listing published" })).toBeVisible();
  expect({ creates, updates, bookings }).toEqual({ creates: 1, updates: 0, bookings: 2 });
});

test("a final revision conflict cannot fall back to creating a second listing", async ({ page }) => {
  let server;
  let finalAttempts = 0;
  let duplicateCreates = 0;
  await startMemberDraft(page, {
    "POST /connect767/v1/listings/draft": (request) => {
      server = acceptedDraft(request.postDataJSON());
      return server;
    },
    "POST /connect767/v1/listings": () => { duplicateCreates++; return { id: 999 }; },
  });
  await page.route(mockCmsUrl + "/wp-json/connect767/v1/listings/316", async (route) => {
    finalAttempts++;
    const request = route.request();
    const parts = await new Request(request.url(), {
      method: "POST", headers: { "content-type": request.headers()["content-type"] }, body: request.postDataBuffer(),
    }).formData();
    expect(parts.get("baseRevision")).toBe(String(server.revision));
    expect(parts.get("clientDraftId")).toBe(server.clientDraftId);
    if (finalAttempts === 1) {
      server = { ...server, revision: server.revision + 1, form: { ...server.form, businessName: "Edited before finalization" } };
      return route.fulfill({ status: 409, json: { code: "c767_draft_conflict", data: { current: server } } });
    }
    return route.fulfill({ json: {
      id: 316, status: "publish", bookingSaved: true, revision: server.revision + 1, clientDraftId: server.clientDraftId,
    } });
  });
  await finishMemberDetails(page);
  await page.getByRole("button", { name: "Continue" }).click();
  const submit = page.getByRole("button", { name: /^Submit Listing\b/ });
  await submit.click();
  await expect(page.getByText("Edited before finalization").first()).toBeVisible();
  await submit.click();
  await expect(page.getByRole("heading", { name: "Listing published" })).toBeVisible();
  expect({ finalAttempts, duplicateCreates }).toEqual({ finalAttempts: 2, duplicateCreates: 0 });
});

test("the text fallback warns about missing photo bytes and preserves form details on reload", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  await startMemberDraft(page);
  await disableDraftSync(page);
  await finishMemberDetails(page);
  const photo = page.locator("[data-form-field]").filter({ has: page.getByText("Profile Photo", { exact: true }) });
  await photo.locator('input[type="file"]').setInputFiles({
    name: "profile.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lY8AAAAASUVORK5CYII=", "base64"),
  });
  await expect(page.getByText(/^Photos could not be saved/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^Some new photos could not be saved/)).toBeVisible();
  await page.getByRole("button", { name: "Continue and reselect missing photos" }).click();
  await expect(page.locator("#contactEmail")).toHaveValue(owner.email);
});

test("one tab protects the offline recovery copy, then releases it to the waiting editor", async ({ page, context }) => {
  await startMemberDraft(page);
  await disableDraftSync(page);
  await expect(page.getByText(/Account synchronization failed/)).toBeVisible();
  const waiting = await context.newPage();
  await signInFixture(waiting);
  await disableDraftSync(waiting);
  await openRoute(waiting, page.url(), /This draft is open in another tab/);
  await page.locator("#businessName").fill("Updated before closing");
  await expect(page.getByText(/Draft saved on this device|Saved on this device/)).toBeVisible();
  await page.close();
  await expect(waiting.locator("#businessName")).toHaveValue("Updated before closing");
});

test("a queued publication follows the CMS on the dashboard without resubmitting or charging again", async ({ page }) => {
  let published = false;
  let writes = 0;
  await page.clock.install();
  await signInFixture(page, {
    "GET /connect767/v1/listings/mine": () => [{
      id: 316, title: "Publishing studio", slug: "studio", tier: "Classified",
      status: published ? "publish" : "draft", publicationPending: !published,
      draftStage: "", bookingEnabled: false, sellProducts: false,
    }],
  });
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/connect767/v1/listings")) writes++;
  });
  await openRoute(page, mockCmsUrl + "/dashboard", /Your listings/);
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Publishing studio" }) });
  await expect(row.getByText("Publishing", { exact: true })).toBeVisible();
  await expect(row.getByRole("link", { name: "Manage Plan" })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("c767-listing-published"))).toBeNull();
  published = true;
  await page.clock.fastForward(21000);
  await expect(row.getByText("Live", { exact: true })).toBeVisible();
  await expect(row.getByRole("link", { name: "Manage Plan" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("c767-listing-published"))).toBeTruthy();
  expect(writes).toBe(0);
});

test("an in-flight photo upload keeps newer edits and final submission reuses the receipt", async ({ page }) => {
  let server;
  let uploads = 0;
  let finished = 0;
  let release;
  const barrier = new Promise((resolve) => { release = resolve; });
  const logoPreview = "https://cms.example.test/saved-logo.png";
  await startMemberDraft(page, {
    "POST /connect767/v1/listings/draft": (request) => {
      const snapshot = request.postDataJSON();
      server = acceptedDraft({ ...snapshot, form: { ...snapshot.form, logoPreview: server?.form.logoPreview } });
      return server;
    },
  });
  const multipart = (request) => new Request(request.url(), {
    method: "POST", headers: { "content-type": request.headers()["content-type"] }, body: request.postDataBuffer(),
  }).formData();
  await page.route(mockCmsUrl + draftPath, async (route) => {
    const request = route.request();
    if (!request.headers()["content-type"]?.startsWith("multipart/")) return route.fallback();
    const parts = await multipart(request);
    expect(parts.get("logo")?.name).toBe("profile.png");
    expect(Number(parts.get("baseRevision"))).toBe(server.revision);
    uploads++;
    await barrier;
    server = acceptedDraft({
      ...Object.fromEntries(parts), step: Number(parts.get("step")),
      form: { ...JSON.parse(parts.get("form")), logoPreview },
    });
    return route.fulfill({ json: server });
  });
  await page.route(mockCmsUrl + "/wp-json/connect767/v1/listings/316", async (route) => {
    const parts = await multipart(route.request());
    expect(Number(parts.get("baseRevision"))).toBe(server.revision);
    expect(parts.has("logo")).toBe(false);
    expect(JSON.parse(parts.get("media")).logo).toBe("keep");
    expect(parts.get("email")).toBe("changed@example.test");
    finished++;
    return route.fulfill({ json: {
      id: 316, status: "publish", bookingSaved: true, revision: server.revision + 1, clientDraftId: server.clientDraftId,
    } });
  });
  await finishMemberDetails(page);
  const photo = page.locator("[data-form-field]").filter({ has: page.getByText("Profile Photo", { exact: true }) });
  await photo.locator('input[type="file"]').setInputFiles({
    name: "profile.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lY8AAAAASUVORK5CYII=", "base64"),
  });
  await expect.poll(() => uploads).toBe(1);
  await page.locator("#contactEmail").fill("changed@example.test");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: /^Submit Listing\b/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Finishing photo upload" })).toBeVisible();
  expect(finished).toBe(0);
  release();
  await expect(page.getByRole("heading", { name: "Listing published" })).toBeVisible();
  expect({ uploads, finished }).toEqual({ uploads: 1, finished: 1 });
  expect(await page.evaluate(() => localStorage.getItem("c767-listing-published"))).toBeTruthy();
});

for (const [scenario, changeCrop] of [
  ["automatic recovery", false],
  ["reviewing an unsynced crop", true],
]) {
  test(`a reload without local photo bytes recovers a committed upload (${scenario})`, async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
    const url = "https://cms.example.test/committed.png";
    let server;
    let uploads = 0;
    await startMemberDraft(page, {
      "POST /connect767/v1/listings/draft": (request) => {
        const snapshot = request.postDataJSON();
        server = acceptedDraft({ ...snapshot, form: { ...server?.form, ...snapshot.form } });
        return server;
      },
      "POST /connect767/v1/listings/316/resume": () => server,
    });
    await page.route(mockCmsUrl + draftPath, async (route) => {
      const request = route.request();
      const contentType = request.headers()["content-type"];
      if (!contentType?.startsWith("multipart/")) return route.fallback();
      const parts = await new Request(request.url(), {
        method: "POST", headers: { "content-type": contentType }, body: request.postDataBuffer(),
      }).formData();
      const hasFile = parts.has("logo");
      expect(JSON.parse(parts.get("media")).logo).toBe(hasFile ? "replace" : "keep");
      server = acceptedDraft({
        ...Object.fromEntries(parts), step: Number(parts.get("step")),
        form: { ...JSON.parse(parts.get("form")), logoPreview: url },
      });
      if (!hasFile) return route.fulfill({ json: server });
      uploads++;
      // Hold the response until the page is discarded.
    });
    await finishMemberDetails(page);
    // Establish the same acknowledged crop baseline before the file is selected.
    await expect.poll(() => server?.form.logoZoom).toBe(1);
    await expect(page.getByText("Draft successfully synchronized with your account.", { exact: true })).toBeVisible();
    const photo = page.locator("[data-form-field]").filter({ has: page.getByText("Profile Photo", { exact: true }) });
    await photo.locator('input[type="file"]').setInputFiles({
      name: "profile.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lY8AAAAASUVORK5CYII=", "base64"),
    });
    await expect.poll(() => server?.form.logoPreview).toBe(url);
    if (changeCrop) {
      // Edit the crop after the upload commits, while the acknowledgement is held.
      await photo.getByRole("button", { name: "Zoom in", exact: true }).click();
      await expect.poll(() => page.evaluate(() => {
        const key = Object.keys(localStorage).find((entry) => entry.startsWith("c767-listing-draft:"));
        return JSON.parse(localStorage.getItem(key) || "null")?.form.logoZoom;
      })).toBe(1.1);
    }
    await page.reload();
    await page.getByRole("button", { name: "Continue and reselect missing photos" }).click();
    const account = page.getByRole("group", { name: "Photos and positioning" });
    if (changeCrop) {
      await expect(account.getByRole("img")).toHaveAttribute("src", url);
      await page.getByRole("button", { name: "Use account changes" }).click();
      await page.getByRole("button", { name: "Apply choices" }).click();
    }
    await expect(photo.getByAltText("Position preview")).toHaveAttribute("src", url);
    await expect(account).toHaveCount(0);
    await page.getByRole("button", { name: "Save & exit" }).click();
    await expect(page).toHaveURL(mockCmsUrl + "/dashboard");
    expect(uploads).toBe(1);
  });
}

test("a lost upload acknowledgement recovers the same batch without resending photos", async ({ page }) => {
  let server;
  let uploads = 0;
  const photoUrl = "https://cms.example.test/profile.png";
  await startMemberDraft(page, {
    "GET /connect767/v1/listings/draft": () => ({ draft: server || null }),
    "POST /connect767/v1/listings/draft": (request) => {
      server = acceptedDraft(request.postDataJSON());
      return server;
    },
    "POST /connect767/v1/listings/316/resume": () => server,
  });
  await page.route(mockCmsUrl + draftPath, async (route) => {
    const request = route.request();
    const contentType = request.headers()["content-type"] || "";
    if (!contentType.startsWith("multipart/form-data")) return route.fallback();
    uploads++;
    const parts = await new Request(request.url(), {
      method: "POST", headers: { "content-type": contentType }, body: request.postDataBuffer(),
    }).formData();
    expect(parts.get("logo")?.name).toBe("profile.png");
    server = acceptedDraft({
      ...Object.fromEntries(parts), step: Number(parts.get("step")),
      form: { ...JSON.parse(parts.get("form")), logoPreview: photoUrl },
    });
    return route.abort("failed");
  });
  await finishMemberDetails(page);
  const photo = page.locator("[data-form-field]").filter({ has: page.getByText("Profile Photo", { exact: true }) });
  await photo.locator('input[type="file"]').setInputFiles({
    name: "profile.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lY8AAAAASUVORK5CYII=", "base64"),
  });
  await expect(page.getByText(/Photos pending upload/)).toBeVisible();
  expect(uploads).toBe(0);
  await page.getByRole("button", { name: "Save & exit" }).click();
  await expect(page.getByText(syncFailureNotice)).toBeVisible();
  await page.getByRole("link", { name: "Resume My Listing" }).click();
  await expect(page.getByText(/Draft successfully synchronized/)).toBeVisible();
  await expect(photo.getByAltText("Position preview")).toHaveAttribute("src", photoUrl);
  expect(uploads).toBe(1);
});

test("intentional guest sign-in transfers only the selected draft to the owner", async ({ page }) => {
  await mockCms(page, {
    "POST /connect767/v1/marketing/events": { recorded: true },
  });
  await openRoute(page, mockCmsUrl + "/listings/submit?tier=free", /Create your listing/i);
  await page.locator("#accountName").fill("Guest name");
  await page.locator("#accountEmail").fill(owner.email);
  await page.locator("#accountPassword").fill("placeholder-draft-123");
  await page.locator("#accountConfirmPassword").fill("placeholder-draft-123");
  await page.locator("#accountTerms").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#businessName").fill("Guest studio");
  await expect(page.getByText(/Draft saved on this device/)).toBeVisible();
  const draftUrl = page.url();
  await signInFixture(page, {
    "GET /connect767/v1/listings/draft": { draft: null },
    "POST /connect767/v1/listings/draft": (request) => acceptedDraft(request.postDataJSON()),
  });
  await page.goto(draftUrl);
  await expect(page.locator("#businessName")).toHaveValue("Guest studio");
  await expect(page.getByText(/Draft successfully synchronized/)).toBeVisible();
  await page.evaluate(() => {
    localStorage.removeItem("c767_auth_token");
    localStorage.removeItem("c767_auth_user");
    window.dispatchEvent(new CustomEvent("c767-auth-changed"));
  });
  await expect(page.getByText("Sign in to resume your listing")).toBeVisible();
  await expect(page.locator("#businessName")).toHaveCount(0);
});

test("a resumed photo removal is explicit, preserves the gallery and survives the next account resume", async ({ page }) => {
  const cover = "https://media.example.test/cover.png";
  const gallery = ["https://media.example.test/b.png", "https://media.example.test/a.png"];
  let server = {
    id: 316, status: "draft", stage: "details", revision: 8, step: 3, clientDraftId: "a".repeat(32),
    form: {
      businessName: "Profile with photos", description: "We cater community events. We offer menus for groups of all sizes.", category: "catering", tier: "free",
      email: owner.email, location: "Roseau, Dominica", yearsExperience: "3", priceTier: "$",
      logoPreview: "https://media.example.test/logo.png", photoPreview: cover,
      coverPosition: "center", coverZoom: 1.2, coverFit: "contain", galleryPreviews: gallery,
      galleryAltByUrl: { [gallery[0]]: "First", [gallery[1]]: "Second" },
    },
  };
  let manifest;
  await signInFixture(page, {
    "POST /connect767/v1/listings/316/resume": () => server,
    "POST /connect767/v1/listings/draft": async (request) => {
      const contentType = request.headers()["content-type"];
      if (contentType.startsWith("multipart/form-data")) {
        const parts = await new Request(request.url(), {
          method: "POST", headers: { "content-type": contentType }, body: request.postDataBuffer(),
        }).formData();
        manifest = JSON.parse(parts.get("media"));
        server = acceptedDraft({
          ...Object.fromEntries(parts), step: 3, form: { ...server.form, logoPreview: "" },
        });
      } else {
        const snapshot = request.postDataJSON();
        expect(snapshot.form).not.toHaveProperty("logoPreview");
        server = acceptedDraft({ ...snapshot, form: { ...server.form, ...snapshot.form } });
      }
      return server;
    },
  });
  const url = mockCmsUrl + "/listings/submit?savedDraft=316";
  await openRoute(page, url, /Help customers connect/);
  await page.getByRole("button", { name: "Remove profile photo" }).click();
  await expect(page.getByText(/Photos pending upload/)).toBeVisible();
  expect(server.form.logoPreview).toContain("logo.png");
  await page.getByRole("button", { name: "Save & exit" }).click();
  await expect(page).toHaveURL(mockCmsUrl + "/dashboard");
  expect(manifest).toEqual({
    logo: "remove", coverPhoto: "keep",
    gallery: [{ url: gallery[0], alt: "First" }, { url: gallery[1], alt: "Second" }],
  });
  await openRoute(page, url, /Help customers connect/);
  await expect(page.getByRole("button", { name: "Remove profile photo" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove cover photo" })).toBeVisible();
  await expect(page.getByAltText("Gallery upload 1")).toHaveAttribute("src", gallery[0]);
  await expect(page.getByAltText("Gallery upload 2")).toHaveAttribute("src", gallery[1]);
});

test("Classified preserves bookings and storefront selection and opens payment only after one final submission", async ({ page }) => {
  let server;
  const final = [];
  const events = [];
  await startMemberDraft(page, {
    "POST /connect767/v1/listings/draft": (request) => {
      const snapshot = request.postDataJSON();
      expect(JSON.stringify(snapshot)).not.toContain("private-wallet@example.test");
      expect(snapshot.form).not.toHaveProperty("bookingPayoutMethod");
      events.push("draft");
      server = acceptedDraft(snapshot);
      return server;
    },
    "POST /connect767/v1/listings/316": async (request) => {
      const parts = await new Request(request.url(), {
        method: "POST", headers: { "content-type": request.headers()["content-type"] }, body: request.postDataBuffer(),
      }).formData();
      events.push("final");
      final.push({ ...Object.fromEntries(parts), bookingSettings: JSON.parse(parts.get("bookingSettings")) });
      return { id: 316, status: "draft", revision: server.revision + 1, clientDraftId: server.clientDraftId, bookingSaved: true };
    },
    "GET /connect767/v1/checkout/config": () => {
      events.push("checkout");
      return { stripeEnabled: true, paypalEnabled: false };
    },
  });
  await finishMemberDetails(page);
  await page.getByRole("checkbox", { name: /Sell products from this listing/ }).check();
  await page.getByRole("checkbox", { name: /Accept bookings and appointments/ }).check();
  await page.getByRole("radio", { name: /Digital payment/ }).check();
  await page.locator("#bookingPayoutDigitalProvider").selectOption("PayPal");
  await page.locator("#bookingPayoutDigitalAccount").fill("private-wallet@example.test");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Select Classified" }).click();
  const submit = page.getByRole("button", { name: "Save listing & add product" });
  await submit.evaluate((button) => { button.click(); button.click(); });
  await expect(page.getByRole("heading", { name: /pay for Classified/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay $40 with card" })).toBeVisible();
  expect(final).toHaveLength(1);
  expect(final[0]).toMatchObject({
    tier: "classified", sellProducts: "1", completeDraft: "1", baseRevision: String(server.revision),
    bookingSettings: { enabled: 1, bookingPayoutMethod: "digital", bookingPayoutDigitalAccount: "private-wallet@example.test" },
  });
  expect(events.slice(-3)).toEqual(["draft", "final", "checkout"]);
});
