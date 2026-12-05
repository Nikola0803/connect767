import { capture, expect, expectReflow, mockCms, mockCmsUrl, openRoute, test } from "./fixtures";

test("an owner manages listing reminders and reschedules a booking across responsive layouts", async ({ page }, testInfo) => {
  const user = { id: 42, name: "Booking Owner", email: "owner@example.test" };
  const listing = { id: 7, slug: "meeting-studio", title: "Meeting Studio", status: "publish", tier: "free", bookingEnabled: true };
  const defaultPreferences = { enabled: false, channels: ["email"], intervals: [1440], quietHours: null, timezone: "", events: ["requested"] };
  const reminder = { id: 108, channel: "email", event: "reminder", status: "scheduled", scheduledAt: "2099-08-11T13:00:00Z", canCancel: true };
  const booking = {
    id: 61, name: "Test Attendee", listingTitle: listing.title, status: "confirmed",
    preferredDate: "2099-08-11", preferredTime: "10:00", timezone: "America/Dominica",
    startUtc: "2099-08-11T14:00:00Z", endUtc: "2099-08-11T14:30:00Z",
    durationMinutes: 30, canCancel: true, canReschedule: true,
  };
  let savedPreferences;
  let rescheduled;
  let markedAlerts;
  const reminderDetails = { preferences: defaultPreferences, inherited: true, history: [reminder] };
  await page.addInitScript((account) => {
    if (location.hostname !== "127.0.0.1") return;
    localStorage.setItem("c767_auth_token", "owner-browser-fixture-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(account));
  }, user);
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user },
    "GET /connect767/v1/account/state": {},
    "GET /connect767/v1/listings/mine": [listing],
    "GET /connect767/v1/bookings/mine": () => [booking],
    "GET /connect767/v1/community/notifications": { notifications: [
      { id: 21, type: "booking_notice", read: false, payload: { bookingId: 61, title: "Owner booking alert", audience: "owner" } },
      { id: 22, type: "booking_notice", read: false, payload: { bookingId: 61, title: "Customer booking alert", audience: "customer" } },
    ] },
    "POST /connect767/v1/community/notifications/read": (request) => {
      markedAlerts = request.postDataJSON().ids;
      return { read: true };
    },
    "GET /connect767/v1/booking-notifications/config": {
      channels: [{ id: "email", label: "Email" }, { id: "in_app", label: "Connect767 in-app" }],
      intervals: [1440, 60, 15], maxIntervals: 4, defaults: defaultPreferences,
      eventOptions: [{ id: "requested", label: "Booking request received" }],
    },
    "GET /connect767/v1/listings/7/booking-notifications": { preferences: defaultPreferences },
    "POST /connect767/v1/listings/7/booking-notifications": (request) => {
      savedPreferences = request.postDataJSON();
      return savedPreferences;
    },
    "GET /connect767/v1/bookings/61/notifications": (request, url) => {
      expect(url.searchParams.get("audience")).toBe("owner");
      return reminderDetails;
    },
    "DELETE /connect767/v1/bookings/61/notifications/108": (request, url) => {
      expect(url.searchParams.get("audience")).toBe("owner");
      return { ...reminderDetails, history: [{ ...reminder, status: "canceled", canCancel: false }] };
    },
    "POST /connect767/v1/bookings/61/reschedule": (request) => {
      rescheduled = request.postDataJSON();
      Object.assign(booking, rescheduled);
      return { booking };
    },
  });

  await openRoute(page, mockCmsUrl + "/dashboard#bookings-rentals", /Bookings & rentals/i);
  const settings = page.getByRole("region", { name: "Booking Notifications & Reminders" });
  await settings.getByText("Listing notification defaults").click();
  await settings.getByLabel("Listing booking time zone").selectOption("America/Dominica");
  await settings.getByRole("checkbox", { name: "Connect767 in-app" }).check();
  await settings.getByRole("checkbox", { name: "Send optional reminders" }).check();
  await settings.getByRole("checkbox", { name: "1 hour" }).check();
  await expectReflow(page, "booking notification settings");
  await capture(page, testInfo, "booking-owner-preferences");
  await settings.getByRole("button", { name: "Save preferences" }).click();
  await expect(settings.getByRole("status")).toContainText("Notification preferences saved.");
  expect(savedPreferences).toEqual({
    bookingTimezone: "America/Dominica",
    preferences: { ...defaultPreferences, enabled: true, channels: ["email", "in_app"], intervals: [1440, 60] },
  });

  await page.locator("summary").filter({ hasText: /^Booking alerts/ }).click();
  await expect(page.getByText("Owner booking alert")).toBeVisible();
  await expect(page.getByText("Customer booking alert")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View booking #61" })).toHaveAttribute("href", "/dashboard?booking=61#bookings-rentals");
  await page.getByRole("button", { name: "Mark booking alerts as read" }).click();
  await expect(page.getByRole("button", { name: "Mark booking alerts as read" })).toHaveCount(0);
  expect(markedAlerts).toEqual([21]);

  await page.getByText("Notifications and reminder history").click();
  const history = page.getByRole("region", { name: "Notification history" });
  await history.getByRole("button", { name: /Cancel reminder for/i }).click();
  await expect(history).toContainText("Canceled");
  await expect(page.getByRole("heading", { name: "Test Attendee · Meeting Studio" })).toBeVisible();
  await page.getByRole("button", { name: "Reschedule" }).click();
  await page.getByLabel("New date").fill("2099-08-12");
  await page.getByLabel("New time").fill("11:15");
  await page.getByRole("button", { name: "Save new time" }).click();
  await expect(page.getByText("Booking rescheduled.", { exact: true })).toBeVisible();
  expect(rescheduled).toEqual({ preferredDate: "2099-08-12", preferredTime: "11:15" });
  await expect(page.getByText("2099-08-12", { exact: true })).toBeVisible();
  await expectReflow(page, "booking after reschedule");
});

test("expanded calendar actions leave room for booking details on wide and narrow screens", async ({ page }) => {
  const user = { id: 42, name: "Booking Owner", email: "owner@example.test" };
  const meetingUrl = `https://example.test/meet/${"a".repeat(180)}`;
  const booking = {
    id: 61, name: "Test Attendee", listingTitle: "Meeting Studio", status: "confirmed",
    preferredDate: "2099-08-11", preferredTime: "10:00", timezone: "America/Dominica",
    startUtc: "2099-08-11T14:00:00Z", endUtc: "2099-08-11T14:30:00Z",
    durationMinutes: 30, canCancel: true, canReschedule: true,
    notes: "A quick chat about the upcoming appointment.",
    meetingUrl, meetingInstructions: `Join at this link:\n${meetingUrl}`,
  };
  await page.addInitScript((account) => {
    if (location.hostname !== "127.0.0.1") return;
    localStorage.setItem("c767_auth_token", "owner-browser-fixture-token");
    localStorage.setItem("c767_auth_user", JSON.stringify(account));
  }, user);
  await mockCms(page, {
    "GET /connect767/v1/auth/me": { user },
    "GET /connect767/v1/account/state": {},
    "GET /connect767/v1/listings/mine": [],
    "GET /connect767/v1/bookings/mine": [booking],
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoute(page, mockCmsUrl + "/dashboard#bookings-rentals", /Bookings & rentals/i);
  const card = page.locator("#booking-61");
  const heading = card.getByRole("heading", { name: "Test Attendee · Meeting Studio" });
  await card.getByText("Add to calendar", { exact: true }).click();

  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(heading).toBeVisible();
    await expect(card.getByText(booking.notes)).toBeVisible();
    await expect(card.getByRole("link", { name: "Google Calendar", exact: true })).toBeVisible();
    await expect(card.getByRole("link", { name: "Outlook", exact: true })).toBeVisible();
    await expect(card.getByRole("link", { name: "Apple Calendar / Download ICS", exact: true })).toBeVisible();
    expect((await heading.boundingBox()).width).toBeGreaterThan(120);
    expect(await card.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await expectReflow(page, `expanded calendar at ${width}px`);
  }
});
