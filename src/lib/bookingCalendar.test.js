import { describe, expect, it } from "vitest";
import { bookingCalendarDownload, bookingCalendarLinks } from "./bookingCalendar";

describe("booking calendar export", () => {
  it("creates an iCalendar download for a dated booking", () => {
    const result = bookingCalendarDownload({
      id: 17,
      listingTitle: "Island consultation",
      preferredDate: "2026-12-12",
      preferredTime: "10:30",
      durationMinutes: 60,
      meetingUrl: "https://meet.example/17",
      meetingInstructions: "Use passcode 767 and join five minutes early.",
    });
    expect(result.filename).toBe("connect767-booking-17.ics");
    expect(decodeURIComponent(result.href)).toContain("SUMMARY:Island consultation");
    expect(decodeURIComponent(result.href)).toContain("DTSTART:20261212T");
    expect(decodeURIComponent(result.href)).toContain("Use passcode 767");
  });

  it("does not offer a download without a booking date", () => {
    expect(bookingCalendarDownload({ id: 1 })).toBeNull();
  });

  it("uses the server UTC schedule and a stable reference", () => {
    const booking = {
      id: 42,
      listingTitle: "Island consultation",
      preferredDate: "2026-11-05",
      preferredTime: "08:00",
      startUtc: "2026-11-05T13:00:00Z",
      endUtc: "2026-11-05T13:45:00Z",
      timezone: "America/New_York",
    };
    const event = decodeURIComponent(bookingCalendarDownload(booking, "/my-bookings?booking=42").href);
    expect(event).toContain("UID:connect767-booking-42@connect767.com");
    expect(event).toContain("DTSTART:20261105T130000Z");
    expect(event).toContain("DTEND:20261105T134500Z");
    expect(event).toContain("URL:https://connect767.com/my-bookings?booking=42");
    expect(new URL(bookingCalendarLinks(booking).google).searchParams.get("dates")).toBe("20261105T130000Z/20261105T134500Z");
  });

  it("keeps guest capabilities and private instructions out of online calendar handoffs", () => {
    const booking = {
      id: 42,
      listingTitle: "Stay",
      checkIn: "2026-11-07",
      checkOut: "2026-11-10",
      allDay: true,
      meetingInstructions: "Private access instructions",
    };
    const manageLink = "/my-bookings#booking=42&token=sample-private-token";
    const file = decodeURIComponent(bookingCalendarDownload(booking, manageLink).href);
    const links = bookingCalendarLinks(booking, manageLink);
    expect(file).toContain("DTSTART;VALUE=DATE:20261107");
    expect(file).toContain("DTEND;VALUE=DATE:20261110");
    expect(file).toContain("Private access instructions");
    expect(file).not.toContain("sample-private-token");
    expect(new URL(links.google).searchParams.get("dates")).toBe("20261107/20261110");
    expect(new URL(links.outlook).searchParams.get("allday")).toBe("true");
    expect(decodeURIComponent(links.google + links.outlook)).not.toMatch(/private-token|Private access|booking=42/);
  });
});
