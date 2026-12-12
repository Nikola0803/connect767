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
