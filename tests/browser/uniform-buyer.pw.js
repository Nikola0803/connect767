import { capture, expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";
import { access } from "node:fs/promises";
import { resolve } from "node:path";

const buyer = { id: 617, name: "Casey Tester", email: "uniform-buyer@example.test", accountType: "customer" };
const session = { token: "test-buyer-token", user: buyer };
const kitPhoto = "https://admin.connect767.com/wp-content/uploads/2026/11/Royal-Blue-Basketball-Uniform-Mockup-1.png";
const kit = {
  key: "basketball-uniform-design-5",
  slug: "basketball-uniform-design-5",
  title: "Basketball Uniform Design 5",
  qty: 10,
  price: 25,
  image: kitPhoto,
  needsShipping: true,
  readyMade: true,
  uniformCategory: "basketball",
  minimumOrderQuantity: 10,
  uniformKitContents: "Jersey and shorts",
  productionTimeline: "About 3–4 weeks from order confirmation to delivery.",
  storeAvailability: "both",
};
const rosterPath = "/checkout?step=roster";

async function openRoster(page, extraRoutes = {}) {
  const mutations = [];
  const accountPayloads = [];
  if (process.env.C767_EVIDENCE_DIR) {
    const localPhoto = resolve(process.env.C767_EVIDENCE_DIR, "basketball-kit.png");
    if (await access(localPhoto).then(() => true, () => false)) {
      await page.route(kitPhoto, (route) => route.fulfill({ path: localPhoto }));
    }
  }
  await page.addInitScript(({ kit }) => {
    if (!sessionStorage.getItem("fixture-cart")) {
      localStorage.setItem("c767_cart_items", JSON.stringify([kit]));
      sessionStorage.setItem("fixture-cart", "1");
    }
  }, { kit });
  function recordCheckout(request) {
    mutations.push(request.url());
    return {};
  }
  await mockCms(page, {
    "GET /connect767/v1/checkout/config": { stripeEnabled: false, paypalEnabled: false, readyMadeArtwork: true },
    "GET /connect767/v1/account/state": { cartItems: [{ ...kit, qty: 15 }] },
    "GET /connect767/v1/auth/me": { user: buyer },
    "POST /connect767/v1/account/state": (request) => { accountPayloads.push(request.postDataJSON()); return {}; },
    "POST /connect767/v1/checkout": recordCheckout,
    "POST /connect767/v1/checkout/intent": recordCheckout,
    "POST /connect767/v1/checkout/paypal/order": recordCheckout,
    "POST /connect767/v1/checkout/local-dominica": recordCheckout,
    "POST /connect767/v1/checkout/quote": recordCheckout,
    ...extraRoutes,
  });
  await openRoute(page, mockCmsUrl + rosterPath, "Checkout");
  return { mutations, accountPayloads };
}

async function fillRegistration(page) {
  await page.getByLabel("Full name").fill(buyer.name);
  await page.getByLabel("Email", { exact: true }).fill(buyer.email);
  await page.getByLabel("Password", { exact: true }).fill("Fixture-password-27!");
  await page.getByLabel("Confirm password").fill("Fixture-password-27!");
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Create account", exact: true }).click();
}

async function signIn(page) {
  const email = page.getByLabel("Email", { exact: true });
  await email.fill(buyer.email);
  await page.getByLabel("Password", { exact: true }).fill("Fixture-password-27!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("new uniform buyer retains the cart, saved rows and the in-progress row without placing an order", async ({ page }, testInfo) => {
  let registration;
  const { mutations, accountPayloads } = await openRoster(page, {
    "POST /connect767/v1/auth/register": (request) => {
      registration = request.postDataJSON();
      return session;
    },
  });
  await page.getByRole("button", { name: "Open cart" }).filter({ visible: true }).click();
  await expect(page.getByText("Ordering in Dominica?", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("No sock selection required. Sock inclusion is unconfirmed.", { exact: true })).toBeVisible();
  await capture(page, testInfo, "uniform-cart");
  await page.getByRole("button", { name: "Close cart" }).click();
  await expect(page.getByRole("spinbutton", { name: "Sock quantity" })).toHaveCount(0);

  await page.getByRole("button", { name: "Men", exact: true }).click();
  await page.getByRole("textbox", { name: "Player or team name" }).fill("Synthetic team");
  await page.getByRole("spinbutton", { name: "Quantity" }).fill("10");
  await page.getByRole("button", { name: /^Add Player/ }).click();
  await page.getByRole("textbox", { name: "Player or team name" }).fill("Incomplete synthetic row");

  await page.getByRole("link", { name: "Create Account", exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/register\/buyer\?redirect=/);
  await expect(page.getByRole("heading", { name: "Create your buyer account" })).toBeVisible();
  await expect(page.getByText(/choose your (listing )?plan/i)).toHaveCount(0);
  await expectReflow(page, "Buyer signup");
  await capture(page, testInfo, "uniform-buyer-signup");
  await fillRegistration(page);

  await expect(page).toHaveURL(mockCmsUrl + rosterPath);
  await expect(page.getByText("Synthetic team", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Player or team name" })).toHaveValue("Incomplete synthetic row");
  expect(registration).toMatchObject({ accountType: "customer", email: buyer.email });
  await page.reload();
  await expect(page.getByText("Synthetic team", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Player or team name" })).toHaveValue("Incomplete synthetic row");
  await page.getByRole("button", { name: "Continue to Review & Checkout" }).click();
  await expect(page).toHaveURL(mockCmsUrl + "/checkout?step=review");
  await expect(page.getByText("Basketball Uniform Design 5 × 10")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Team Roster Confirmed")).toBeVisible();
  await expectReflow(page, "Uniform checkout review");
  expect(mutations).toEqual([]);
  expect(JSON.stringify(accountPayloads)).not.toMatch(/Synthetic team|Incomplete synthetic row/);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/Synthetic team|Incomplete synthetic row|c767_ready_made_roster/);
});

test("an existing checkout email offers sign-in and retains the buyer's work", async ({ page }) => {
  await openRoster(page, { "POST /connect767/v1/auth/login": session });
  await page.route("**/wp-json/connect767/v1/auth/register", (route) => route.fulfill({
    status: 409,
    json: { code: "c767_email_exists", message: "An account with that email already exists." },
  }));
  await page.getByRole("textbox", { name: "Player or team name" }).fill("Return to this entry");
  await expect(page.getByText("Roster draft saved on this device.", { exact: true })).toBeVisible();
  await openRoute(page, mockCmsUrl + "/auth/register?redirect=" + encodeURIComponent(rosterPath), "Create your buyer account");
  await fillRegistration(page);
  await page.getByRole("link", { name: "Sign in with this email" }).click();
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(buyer.email);
  await signIn(page);
  await expect(page).toHaveURL(mockCmsUrl + rosterPath);
  await expect(page.getByRole("textbox", { name: "Player or team name" })).toHaveValue("Return to this entry");
});

test("an email verification handoff retains the checkout link without starting a session prematurely", async ({ page }) => {
  const { mutations } = await openRoster(page, {
    "POST /connect767/v1/auth/register": { verificationRequired: true },
    "POST /connect767/v1/auth/login": session,
  });
  await page.getByRole("textbox", { name: "Player or team name" }).fill("Resume after verification");
  await page.getByRole("link", { name: "Create Account", exact: true }).click();
  await fillRegistration(page);
  await expect(page.getByText("Check your email", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("c767_auth_token"))).toBeNull();
  await openRoute(page, mockCmsUrl + "/auth/login", "Welcome back");
  await signIn(page);
  await expect(page).toHaveURL(mockCmsUrl + rosterPath);
  await expect(page.getByRole("textbox", { name: "Player or team name" })).toHaveValue("Resume after verification");
  expect(mutations).toEqual([]);
});

test("a studio registration link opens the buyer signup form", async ({ page }) => {
  const studioPath = "/uniforms?sport=soccer";
  const main = await openRoute(page, mockCmsUrl + "/auth/register?redirect=" + encodeURIComponent(studioPath), "Create your buyer account");
  await expect(main.getByLabel("Full name")).toBeVisible();
  await expect(main.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
    "href",
    "/auth/login?redirect=%2Funiforms%3Fsport%3Dsoccer&buyer=1",
  );
});

test("directory signup still reaches business listing plan selection", async ({ page }) => {
  await mockCms(page, { "GET /wp/v2/listing_category": [] });
  await openRoute(page, mockCmsUrl + "/auth/register");
  await expect(page.getByRole("button", { name: "Select Free Listing" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select Classified" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create your buyer account" })).toHaveCount(0);
});
