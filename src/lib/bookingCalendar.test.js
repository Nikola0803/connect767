import { describe, expect, it } from "vitest";
import { bookingCalendarDownload } from "./bookingCalendar";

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
});
