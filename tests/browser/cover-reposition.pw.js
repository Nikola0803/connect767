import { expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

const owner = { id: 42, name: "Listing Owner", email: "owner@example.test", accountType: "business" };
const listing = { id: 316, title: "Island Trail Tours", slug: "island-trail-tours", status: "publish" };
const photo = "https://media.example.test/trail.png";
const button = (scope, name) => scope.getByRole("button", { name, exact: true });

async function setup(page, routes) {
  await page.addInitScript((user) => {
    if (location.hostname !== "127.0.0.1") return;
    localStorage.setItem("c767_auth_token", "local-cover-editor-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(user));
  }, owner);
  // Exact-fit artwork has no overflow at 100%. Dragging must still work on both axes.
  await page.route(photo, (route) => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><circle cx="600" cy="450" r="240"/></svg>',
  }));
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user: owner },
    "GET /connect767/v1/account/state": {},
    "GET /connect767/v1/account/orders": { orders: [], hasMore: false },
    "GET /connect767/v1/listings/mine": [],
    "GET /connect767/v1/bookings/mine": [],
    ...routes,
  });
  const dialog = page.getByRole("dialog", { name: "Reposition cover photo" });
  const frame = dialog.getByRole("group", { name: "Cover photo position" });
  const zoom = dialog.getByRole("slider", { name: "Photo zoom" });
  return { dialog, frame, zoom };
}

test("listing signup only enables gestures in Reposition and discards unconfirmed edits", async ({ page }) => {
  const { dialog, frame, zoom } = await setup(page, {
    "POST /connect767/v1/listings/316/resume": {
      id: 316, status: "draft", stage: "details", revision: 8, step: 3, clientDraftId: "a".repeat(32),
      form: {
        businessName: listing.title, description: "We lead walking tours around Roseau. We can arrange private group tours.", category: "catering", tier: "free",
        email: owner.email, location: "Roseau, Dominica", yearsExperience: "3", priceTier: "$",
        photoPreview: photo, coverPosition: "center", coverZoom: 1, coverFit: "smart",
      },
    },
  });
  await openRoute(page, mockCmsUrl + "/listings/submit?savedDraft=316", /Help customers connect/);
  const dispatchWheel = (target) => target.evaluate((element) =>
    element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })),
  );
  for (const mode of ["Smart", "Full image"]) {
    await button(page, mode).click();
    await expect(button(page, mode)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("slider", { name: "Photo zoom" })).toHaveCount(0);
    const preview = page.locator(`img[src="${photo}"]:not([aria-hidden])`).first();
    await expect(preview).toBeVisible();
    expect(await dispatchWheel(preview)).toBe(true);
    await expect(dialog).toHaveCount(0);
  }
  await button(page, "Reposition").click();
  await expect(frame).toBeVisible();
  await expectReflow(page, "cover editor");
  expect(await dispatchWheel(frame)).toBe(false);
  await expect(zoom).not.toHaveValue("1");
  await button(dialog, "Reset").click();
  await expect(zoom).toHaveValue("1");
  await frame.press("ArrowRight");
  await expect(zoom).not.toHaveValue("1");
  await frame.press("Escape");
  await expect(button(page, "Full image")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Reposition").click();
  await expect(zoom).toHaveValue("1");
  await button(dialog, "Zoom in").click();
  await button(dialog, "Cancel").click();
  await expect(button(page, "Full image")).toHaveAttribute("aria-pressed", "true");
});

test("a diagonal drag updates the directory preview and the applied crop survives saving and reopening", async ({ page }) => {
  let media = { coverPhoto: photo, coverPosition: "center", coverZoom: 1, coverFit: "smart", gallery: [] };
  const writes = [];
  const { dialog, frame, zoom } = await setup(page, {
    "GET /wp/v2/listing": () => [{
      id: listing.id, slug: listing.slug, title: { rendered: listing.title }, featured_image: { url: photo },
      acf: { cover_fit: media.coverFit, cover_position: media.coverPosition, cover_zoom: media.coverZoom },
    }],
    "GET /connect767/v1/listings/mine": [listing],
    "GET /connect767/v1/listings/316/media": () => media,
    "GET /connect767/v1/network/identities": { profiles: [] },
    "GET /connect767/v1/network/status": {
      profiles: { [listing.id]: { type: "business", canFollow: false, followers: 0, following: 0 } },
    },
    "POST /connect767/v1/listings/316/media": async (request) => {
      const fields = await new Request(request.url(), {
        method: "POST", headers: { "content-type": request.headers()["content-type"] }, body: request.postDataBuffer(),
      }).formData();
      writes.push(Object.fromEntries(fields));
      media = { ...media, ...writes.at(-1), coverZoom: Number(fields.get("coverZoom")) };
      return media;
    },
  });
  const profile = mockCmsUrl + "/listings/" + listing.slug;
  const edit = async () => {
    await openRoute(page, profile + "/edit?quickEdit=photos", /Edit photos/i);
    await button(page, "Adjust cover photo crop").click();
    await button(page, "Reposition").click();
    await expect(frame).toBeVisible();
  };
  await edit();
  await frame.scrollIntoViewIfNeeded();
  const box = await frame.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 24, y - 24, { steps: 4 });
  await page.mouse.up();
  await expect(zoom).not.toHaveValue("1");
  const crop = await frame.locator("img").evaluate((image) => image.style.objectPosition);
  const [left, top] = crop.split(" ").map(parseFloat);
  expect(left).toBeLessThan(50);
  expect(top).toBeGreaterThan(50);
  const scale = Number(await zoom.inputValue());
  const photos = dialog.locator(`img[src="${photo}"]`);
  await expect(photos).toHaveCount(2);
  for (const image of await photos.all()) await expect(image).toHaveCSS("object-position", crop);

  await button(dialog, "Apply").click();
  await expect(button(page, "Reposition")).toHaveAttribute("aria-pressed", "true");
  expect(writes).toHaveLength(0);
  const profileStatus = page.waitForResponse((response) =>
    response.url().startsWith(mockCmsUrl + "/wp-json/connect767/v1/network/status?"));
  await button(page, "Save photos").click();
  await expect(page).toHaveURL(profile);
  expect(writes).toEqual([{ coverFit: "manual-cover", coverPosition: crop, coverZoom: expect.any(String) }]);
  expect(media.coverZoom).toBeCloseTo(scale, 1);
  await expect(page.locator("#listing-gallery section img")).toHaveCSS("object-position", crop);
  const statusResponse = await profileStatus;
  expect(statusResponse.ok()).toBe(true);
  expect(await statusResponse.finished()).toBeNull();
  await edit();
  await expect(frame.locator("img")).toHaveCSS("object-position", crop);
  expect(Number(await zoom.inputValue())).toBe(scale);
});
