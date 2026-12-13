import { describe, expect, it } from "vitest";
import {
  bookingRateUnit,
  bookingRateLabel,
  bookingTypeLabel,
  bookingTypeOptions,
  isRentalBookingType,
  normalizeBookingPriceUnit,
  normalizeBookingType,
  normalizeRentalRateUnit,
  rentalBookingTypes,
  rentalUnitsBetween,
} from "./bookingTypes";

describe("booking types", () => {
  it("offers appointment and consultation options before the rental industries", () => {
    expect(bookingTypeOptions.slice(0, 2)).toEqual([
      { value: "appointment", label: "Appointment or service" },
      { value: "consultation", label: "Consultation" },
    ]);
    expect(bookingTypeOptions.slice(2).map((option) => option.value)).toEqual(
      rentalBookingTypes.map((industry) => industry.slug),
    );
  });

  it("keeps consultations distinct and uses meeting pricing", () => {
    expect(normalizeBookingType("consultation")).toBe("consultation");
    expect(bookingTypeLabel("consultation")).toBe("Consultation");
    expect(isRentalBookingType("consultation")).toBe(false);
    expect(bookingRateUnit("consultation")).toBe("booking");
    expect(normalizeBookingPriceUnit("free", "consultation")).toBe("free");
    expect(normalizeBookingType("rental")).toBe("rental");
    expect(normalizeBookingType("unknown")).toBe("appointment");
  });

  it.each([
    ["event-venues", "Event Venues"],
    ["tents-tables-and-chairs", "Tents, Tables & Chairs"],
  ])("offers %s as a daily booking type", (value, label) => {
    expect(bookingTypeOptions).toContainEqual({ value, label });
    expect(bookingRateUnit(value)).toBe("day");
    expect(bookingRateLabel(value)).toBe("Daily");
  });

  it("assigns the requested nightly, monthly, and daily rate units", () => {
    expect(bookingRateUnit("apartments")).toBe("night");
    expect(bookingRateUnit("hotels")).toBe("night");
    expect(bookingRateUnit("short-term-rental-housing")).toBe("night");
    expect(bookingRateUnit("long-term-rental-housing")).toBe("month");
    expect(bookingRateUnit("vehicles")).toBe("day");
    expect(bookingRateUnit("appointment")).toBe("booking");
    expect(bookingRateLabel("vehicles")).toBe("Daily");
  });

  it("calculates calendar days and weekly, monthly, and yearly billing periods", () => {
    expect(rentalUnitsBetween("2030-01-01", "2030-01-04", "day")).toBe(3);
    expect(rentalUnitsBetween("2030-01-01", "2030-01-15", "week")).toBe(2);
    expect(rentalUnitsBetween("2030-01-01", "2030-03-02", "month")).toBe(2);
    expect(rentalUnitsBetween("2030-01-01", "2031-01-02", "year")).toBe(2);
    expect(normalizeRentalRateUnit("week", "apartments")).toBe("week");
    expect(normalizeRentalRateUnit("invalid", "apartments")).toBe("night");
  });
});
