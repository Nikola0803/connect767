import { describe, expect, it } from "vitest";
import { bookingTimeZoneLabel, resolveBookingMinute, zonedMinute } from "./bookingTimeZone";

describe("booking time zones", () => {
  it("resolves a customer time and converts across midnight into the listing zone", () => {
    const booking = resolveBookingMinute("2030-07-05", "22:30", "America/Los_Angeles");

    expect(booking).toEqual({ status: "valid", instant: new Date("2030-07-06T05:30:00Z") });
    expect(zonedMinute("America/Dominica", booking.instant)).toBe("2030-07-06T01:30");
  });

  it("uses the selected date's daylight-saving offset", () => {
    expect(resolveBookingMinute("2030-01-10", "13:00", "America/New_York").instant)
      .toEqual(new Date("2030-01-10T18:00:00Z"));
    expect(resolveBookingMinute("2030-07-10", "13:00", "America/New_York").instant)
      .toEqual(new Date("2030-07-10T17:00:00Z"));
    expect(bookingTimeZoneLabel("America/New_York", new Date("2030-07-10T17:00:00Z")))
      .toBe("America/New York (EDT)");
  });

  it("reports skipped and repeated clock times, including half-hour transitions", () => {
    expect(resolveBookingMinute("2030-03-10", "02:30", "America/New_York")).toEqual({ status: "invalid" });
    expect(resolveBookingMinute("2030-11-03", "01:30", "America/New_York")).toEqual({ status: "ambiguous" });
    expect(resolveBookingMinute("2030-04-07", "01:45", "Australia/Lord_Howe")).toEqual({ status: "ambiguous" });
  });

  it("handles WordPress fixed offsets and midnight consistently", () => {
    expect(resolveBookingMinute("2030-01-02", "00:00", "+05:45").instant)
      .toEqual(new Date("2030-01-01T18:15:00Z"));
    expect(zonedMinute("-03:30", new Date("2030-01-02T02:00:00Z"))).toBe("2030-01-01T22:30");
    expect(zonedMinute("+00:00", new Date("2030-01-02T00:00:00Z"))).toBe("2030-01-02T00:00");
    expect(bookingTimeZoneLabel("+00:00")).toBe("UTC");
    expect(bookingTimeZoneLabel("-03:30")).toBe("UTC-03:30");
  });

  it("rejects impossible dates, times, and unrecognized time zones", () => {
    expect(resolveBookingMinute("2030-02-30", "13:00", "UTC")).toEqual({ status: "invalid" });
    expect(resolveBookingMinute("2030-01-10", "24:00", "UTC")).toEqual({ status: "invalid" });
    expect(resolveBookingMinute("2030-01-10", "13:00", "Unknown/Zone")).toEqual({ status: "invalid" });
    expect(zonedMinute("Unknown/Zone", new Date("2030-01-02T00:00:00Z"))).toBe("");
  });
});
