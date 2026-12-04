import { capture, expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("a guest manages booking reminders and opens the calendar options on a small screen", async ({ page }, testInfo) => {
  const guestToken = "fixture-guest-capability";
  const customer = { id: 42, name: "Different Account", email: "other@example.test" };
  const booking = {
    id: 61,
    listingTitle: "Island consultations",
    listingSlug: "island-consultations",
    status: "confirmed",
    startUtc: "2099-08-11T14:00:00Z",
    endUtc: "2099-08-11T14:30:00Z",
    timezone: "America/Dominica",
    canCancel: true,
  };
  const defaultPreferences = { enabled: false, channels: ["email"], intervals: [60], quietHours: null, timezone: "", events: [] };
  const reminder = { id: 108, channel: "email", event: "reminder", status: "scheduled", scheduledAt: "2099-08-11T13:00:00Z", canCancel: true };
  const details = {
    preferences: defaultPreferences,
    inherited: false,
    contact: { email: "guest@example.test", emailVerified: true },
    history: [reminder],
  };
  const confirmGuest = (request, url) => {
    expect(request.headers()["x-c767-booking-token"]).toBe(guestToken);
    expect(request.headers()).not.toHaveProperty("authorization");
    expect(url.href).not.toContain(guestToken);
  };

  await page.addInitScript((account) => {
    if (location.hostname !== "127.0.0.1") return;
    localStorage.setItem("c767_auth_token", "unrelated-account-test-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(account));
  }, customer);
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user: customer },
    "GET /connect767/v1/account/state": {},
    "GET /connect767/v1/booking-notifications/config": {
      channels: [{ id: "email", label: "Email" }, { id: "in_app", label: "Connect767 in-app", requiresAccount: true }],
      intervals: [1440, 60, 15],
      maxIntervals: 4,
      defaults: defaultPreferences,
    },
    "GET /connect767/v1/bookings/61/manage": (request, url) => {
      confirmGuest(request, url);
      return booking;
    },
    "GET /connect767/v1/bookings/61/notifications": (request, url) => {
      confirmGuest(request, url);
      expect(url.searchParams.get("audience")).toBe("customer");
      return details;
    },
    "POST /connect767/v1/bookings/61/notifications": (request, url) => {
      confirmGuest(request, url);
      expect(request.postDataJSON()).toEqual({ preferences: { ...defaultPreferences, enabled: true, intervals: [60, 15] } });
      return { ...details, preferences: request.postDataJSON().preferences };
    },
    "DELETE /connect767/v1/bookings/61/notifications/108": (request, url) => {
      confirmGuest(request, url);
      return { ...details, history: [{ ...reminder, status: "canceled", canCancel: false }] };
    },
  });

  const main = await openRoute(page, mockCmsUrl + "/my-bookings#booking=61&token=" + guestToken, "Island consultations");
  await expect(page).toHaveURL(mockCmsUrl + "/my-bookings");
  const title = await main.getByRole("heading", { name: "Manage booking" }).boundingBox();
  const header = await page.getByRole("banner").boundingBox();
  expect(title.y).toBeGreaterThanOrEqual(header.y + header.height);
  const persistedGuestToken = await page.evaluate((token) => {
    return [document.cookie, JSON.stringify(localStorage), JSON.stringify(sessionStorage), JSON.stringify(history.state)]
      .some((value) => value.includes(token));
  }, guestToken);
  expect(persistedGuestToken).toBe(false);
  await expect(main.getByText("Verified", { exact: true })).toBeVisible();
  await expect(main.getByRole("checkbox", { name: "Connect767 in-app" })).toHaveCount(0);
  await main.getByRole("checkbox", { name: "Send optional reminders" }).check();
  await main.getByRole("checkbox", { name: "15 minutes" }).check();
  await main.getByRole("button", { name: "Save booking preferences" }).click();
  await expect(main.getByText("Booking preferences saved.", { exact: true })).toBeVisible();
  await main.getByRole("heading", { name: "Booking Notifications & Reminders" }).scrollIntoViewIfNeeded();
  await capture(page, testInfo, "guest-booking-notifications");
  await main.getByText("Add to calendar", { exact: true }).click();
  const calendar = main.getByRole("link", { name: "Apple Calendar / Download ICS" });
  await expect(calendar).toBeVisible();
  const calendarHref = decodeURIComponent(await calendar.getAttribute("href"));
  expect(calendarHref).toContain("DTSTART:20990811T140000Z");
  expect(calendarHref).not.toContain(guestToken);
  await expectReflow(page, "guest booking reminders and calendar");
  await capture(page, testInfo, "guest-booking-preferences");
  await main.getByRole("button", { name: /^Cancel reminder/ }).click();
  await expect(main.getByText("Reminder canceled.", { exact: true })).toBeVisible();
  await expect(main.getByText("#61 · Confirmed", { exact: false })).toBeVisible();
});
