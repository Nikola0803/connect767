import { expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

const owner = { id: 42, name: "Listing Owner", email: "quick-edit-owner@example.test", accountType: "business" };
const listing = {
  id: 207,
  slug: "quick-edit-fixture",
  title: { rendered: "Island Trail Tours" },
  content: { rendered: "Guided heritage and nature walks." },
  acf: { category_slug: "tourism-services", location: "Dominica" },
};
const publicPath = `/listings/${listing.slug}`;
const mediaPath = `/connect767/v1/listings/${listing.id}/media`;
const bookingPath = `/connect767/v1/listings/${listing.id}/booking`;
const savedGalleryPhoto = "https://media.example.test/gallery.jpg";
const ownedListing = { id: listing.id, slug: listing.slug, title: "Island Trail Tours", status: "publish", sellProducts: true };

async function setup(page, routes, { signedIn = true, ownsListing = true } = {}) {
  if (signedIn) {
    await page.addInitScript((user) => {
      if (location.hostname !== "127.0.0.1") return;
      localStorage.setItem("c767_auth_token", "local-quick-edit-token");
      localStorage.setItem("c767_auth_user", JSON.stringify(user));
    }, owner);
  }
  await mockCms(page, {
    "GET /wp/v2/listing": [listing],
    "GET /connect767/v1/auth/me": { user: owner },
    "GET /connect767/v1/account/state": {},
    "GET /connect767/v1/account/orders": { orders: [], hasMore: false },
    "GET /connect767/v1/listings/mine": ownsListing ? [ownedListing] : [],
    "GET /connect767/v1/network/identities": { profiles: ownsListing ? [ownedListing] : [] },
    [`GET /connect767/v1/listings/${listing.slug}/products`]: [],
    [`GET /connect767/v1/listings/${listing.slug}/storefront-settings`]: {},
    "GET /connect767/v1/bookings/mine": [],
    ...routes,
  });
}

test("an owner edits the gallery from the mobile account menu without saving other listing fields", async ({ page }) => {
  const media = {
    logo: "", logoPosition: "center", logoZoom: 1,
    coverPhoto: "", coverPosition: "center", coverZoom: 1, coverFit: "smart",
    gallery: [{ url: savedGalleryPhoto, alt: "A trail photo" }],
  };
  const listingWrites = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && path.startsWith("/wp-json/connect767/v1/listings/")) listingWrites.push(path);
  });
  let mediaFields;
  await setup(page, {
    [`GET ${mediaPath}`]: media,
    [`POST ${mediaPath}`]: (request) => {
      mediaFields = request.postData();
      return { ...media, gallery: [] };
    },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const storefront = ["products", "storefront-settings"].map((part) =>
    page.waitForResponse((response) => new URL(response.url()).pathname === `/wp-json/connect767/v1/listings/${listing.slug}/${part}`),
  );
  await openRoute(page, mockCmsUrl + publicPath);
  await Promise.all(storefront);
  await expect(page.getByRole("link", { name: /Edit photos/i })).toHaveCount(0);
  await page.getByRole("button", { name: "Open menu" }).click();
  const mobileMenu = page.getByRole("navigation", { name: "Mobile menu" });
  await mobileMenu.getByRole("link", { name: /Edit photos/i }).click();
  await expect(page).toHaveURL(`${mockCmsUrl}${publicPath}/edit?quickEdit=photos`);
  await expect(page.getByRole("heading", { name: /Edit photos/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /Continue/i })).toHaveCount(0);
  await expect(page.locator("#contactEmail")).toHaveCount(0);
  await expectReflow(page, "quick photo editor");

  await page.getByRole("button", { name: "Remove gallery photo 1", exact: true }).click();
  await page.getByLabel("Upload profile photo", { exact: true }).setInputFiles("public/uploads/kalinago-tours-logo.png");
  // WebKit routes local blob previews through the fixture's 1x1 image stub.
  // Let it decode the actual selected file before testing the pan axis.
  const coverPath = "public/uploads/kalinago-tours-walking.jpeg";
  await page.route("blob:" + mockCmsUrl + "/**", (route) => route.fulfill({ path: coverPath, contentType: "image/jpeg" }));
  await page.getByLabel("Upload cover photo", { exact: true }).setInputFiles(coverPath);
  await expect(page.getByRole("img", { name: "Cover photo", exact: true })).toBeVisible();
  await expect(page.getByText("Recommended: 1600 × 1200 pixels (4:3).", { exact: true })).toBeVisible();
  const crop = page.getByRole("group", { name: /Photo position/ });
  const cover = page.getByAltText("Cover photo", { exact: true });
  await expect.poll(() => cover.evaluate((img) => img.naturalWidth / img.naturalHeight)).toBeGreaterThan(4 / 3);
  await crop.press("ArrowLeft");
  await expect(cover).toHaveCSS("object-position", "55% 50%");
  await expect(page.getByRole("slider", { name: "Photo zoom" })).toHaveValue("1");
  await page.getByRole("button", { name: "Done adjusting cover photo crop" }).click();
  await expect(cover).toHaveCSS("object-position", "55% 50%");
  await page.getByRole("button", { name: /Save photos/i }).click();
  await expect(page).toHaveURL(mockCmsUrl + publicPath);
  expect(listingWrites).toEqual([`/wp-json${mediaPath}`]);
  expect(mediaFields).toContain('name="existingGallery"\r\n\r\n[]');
  expect(mediaFields).toContain(`name="galleryBase"\r\n\r\n["${savedGalleryPhoto}"]`);
  expect(mediaFields).toContain('name="logo"; filename="kalinago-tours-logo.png"');
  expect(mediaFields).toContain('name="coverPhoto"; filename="kalinago-tours-walking.jpeg"');
  expect(mediaFields).toContain('name="coverPosition"\r\n\r\n55% 50%');
  expect(mediaFields).toContain('name="coverFit"\r\n\r\nmanual-cover');
  expect(mediaFields).not.toContain('name="description"');
  expect(mediaFields).not.toContain('name="sellProducts"');
});

test("booking quick edit saves the booking only and keeps the storefront payout details", async ({ page }) => {
  const listingWrites = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && path.startsWith("/wp-json/connect767/v1/listings/")) listingWrites.push(path);
  });
  let payload;
  await setup(page, {
    [`GET ${bookingPath}`]: {
      bookingEnabled: true,
      bookingType: "appointment",
      bookingPriceUnit: "free",
      bookingPriceCents: 0,
      bookingDurationMinutes: 30,
      bookingMaxDurationMinutes: 120,
      bookingMeetingUrl: "https://meet.example.test/owner",
      bookingMeetingInstructions: "Bring your notes.",
      bookingPayoutMethod: "digital",
      bookingPayoutDigitalProvider: "PayPal",
      bookingPayoutDigitalAccount: "payout@example.test",
    },
    [`POST ${bookingPath}`]: (request) => {
      payload = request.postDataJSON();
      return { listingStatus: "publish" };
    },
  });
  await openRoute(page, `${mockCmsUrl}/dashboard#my-listings`, "Your listings");
  await page.getByRole("link", { name: "Booking settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Booking settings/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /Continue/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Save booking settings/i })).toBeVisible();
  const invitation = page.getByLabel("Meeting link & attendee instructions");
  await expect(invitation).toHaveValue(/https:\/\/meet\.example\.test\/owner/);
  await invitation.fill("https://meet.example.test/new\nPlease arrive five minutes early.");
  await page.getByRole("button", { name: /Save booking settings/i }).click();
  await expect(page).toHaveURL(/\/dashboard#my-listings$/);
  await expect(page.getByRole("status").filter({ hasText: "Booking settings saved." })).toBeVisible();
  expect(listingWrites).toEqual([`/wp-json${bookingPath}`]);
  expect(payload).toMatchObject({
    bookingMeetingUrl: "https://meet.example.test/new",
    bookingMeetingInstructions: "Please arrive five minutes early.",
    bookingPriceUnit: "free",
    bookingPayoutDigitalProvider: "PayPal",
    bookingPayoutDigitalAccount: "payout@example.test",
  });
});

test("a signed-in non-owner never gets the shortcuts or private settings from a direct link", async ({ page }) => {
  const privateReads = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === `/wp-json${mediaPath}` || path === `/wp-json${bookingPath}`) privateReads.push(path);
  });
  await setup(page, {}, { ownsListing: false });
  await page.setViewportSize({ width: 390, height: 844 });
  const identities = page.waitForResponse((response) => new URL(response.url()).pathname === "/wp-json/connect767/v1/network/identities");
  const storefront = ["products", "storefront-settings"].map((part) =>
    page.waitForResponse((response) => new URL(response.url()).pathname === `/wp-json/connect767/v1/listings/${listing.slug}/${part}`),
  );
  await openRoute(page, mockCmsUrl + publicPath);
  await Promise.all(storefront);
  await page.getByRole("button", { name: "Open menu" }).click();
  await identities;
  const mobileMenu = page.getByRole("navigation", { name: "Mobile menu" });
  await expect(mobileMenu).toBeVisible();
  await expect(mobileMenu.getByText("Loading your profiles…")).toHaveCount(0);
  await expect(mobileMenu.getByRole("link", { name: /Edit photos|Booking settings/i })).toHaveCount(0);
  await openRoute(page, `${mockCmsUrl}${publicPath}/edit?quickEdit=photos`);
  await expect(page.getByRole("button", { name: /Save photos/i })).toHaveCount(0);
  await expect(page.getByText(/(only|must be).*(owner|own)|do not own|don.t own|not.*your listing|permission/i).first()).toBeVisible();
  expect(privateReads).toEqual([]);
});
