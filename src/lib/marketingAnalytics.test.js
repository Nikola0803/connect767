import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./config", () => ({
  config: { customApiUrl: "https://admin.connect767.test/wp-json/connect767/v1" },
  isLiveApi: true,
}));

import { trackMarketingEvent, trackMarketingEventOnce } from "./marketingAnalytics";

describe("privacy-minimized marketing analytics", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState({}, "", "/auth/register?utm_source=facebook&utm_medium=social&utm_campaign=dominica-launch");
    Object.defineProperty(document, "referrer", { configurable: true, value: "" });
    Object.defineProperty(navigator, "doNotTrack", { configurable: true, value: "0" });
    global.fetch = vi.fn().mockResolvedValue({ ok: true });
  });

  it("sends only allow-listed events with opaque IDs and UTM attribution", async () => {
    await trackMarketingEvent("registration_started");

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0];
    const body = JSON.parse(options.body);
    expect(url).toContain("/marketing/events");
    expect(body).toMatchObject({
      event: "registration_started",
      source: "facebook",
      medium: "social",
      campaign: "dominica-launch",
    });
    expect(body.visitorId).toBeTruthy();
    expect(body.sessionId).toBeTruthy();
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("ip");
  });

  it("does not send arbitrary event names", async () => {
    expect(await trackMarketingEvent("publish_campaign")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends an allow-listed performance sample without personal data", async () => {
    await trackMarketingEvent("performance_metric", {
      metadata: { lcp: 1800, cls: 0.04, connection: "4g" },
    });

    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body).toMatchObject({
      event: "performance_metric",
      path: "/auth/register",
      metadata: { lcp: 1800, cls: 0.04, connection: "4g" },
    });
    expect(body).not.toHaveProperty("visitorId");
    expect(body).not.toHaveProperty("sessionId");
    expect(body.path).not.toContain("?");
    expect(body.metadata).not.toHaveProperty("email");
    expect(body.metadata).not.toHaveProperty("ip");
  });

  it("honors browser Do Not Track", async () => {
    Object.defineProperty(navigator, "doNotTrack", { configurable: true, value: "1" });
    expect(await trackMarketingEvent("page_view")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("records a funnel start once per browser session", () => {
    trackMarketingEventOnce("listing_started", "listing_form");
    trackMarketingEventOnce("listing_started", "listing_form");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("tracks one draft resume without draft contents, contact data, or browser IDs", async () => {
    const eventKey = "c0c4fa3d-9193-45cf-a132-e48419143a70";
    await trackMarketingEventOnce("listing_draft_resumed", `resume_${eventKey}`, {
      eventKey,
      path: "/listings/submit?email=private@example.test",
      metadata: { roster: ["Fixture Person"] },
    });
    await trackMarketingEventOnce("listing_draft_resumed", `resume_${eventKey}`, { eventKey });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      event: "listing_draft_resumed", path: "/listings/submit", eventKey,
    });
    expect(await trackMarketingEvent("listing_published")).toBe(false);
  });

  it.each([
    "/auth/reset-password?key=private&login=buyer",
    "/auth/forgot-password?email=private@example.test",
    "/checkout?step=roster&email=private@example.test",
    "/dashboard?booking=42",
    "/listings/submit?draft=private-draft",
    "/listings/fixture/edit?manageBookings=1",
    "/my-bookings?token=private-ticket",
  ])("removes private query strings from analytics on %s but uses the UTM source", async (location) => {
    window.history.replaceState({}, "", `${location}&utm_source=campaign-test`);
    await trackMarketingEvent("page_view");

    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.path).toBe(location.split("?")[0]);
    expect(payload.source).toBe("campaign-test");
  });
});
