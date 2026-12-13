import { categoryTaxonomy } from "../data/industries";

const rentalCategory = categoryTaxonomy.find((category) => category.slug === "rentals");

const NIGHTLY_TYPES = new Set(["apartments", "hotels", "short-term-rental-housing", "rental"]);
const MONTHLY_TYPES = new Set(["long-term-rental-housing"]);
export const MAX_MEETING_DURATION_MINUTES = 24 * 60;
export const rentalRateUnitOptions = [
  { value: "night", label: "Nightly" },
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
  { value: "year", label: "Yearly" },
];

export const rentalBookingTypes = rentalCategory?.industries || [];
export const bookingTypeOptions = [
  { value: "appointment", label: "Appointment or service" },
  { value: "consultation", label: "Consultation" },
  ...rentalBookingTypes.map(({ slug, label }) => ({ value: slug, label })),
];

export function isRentalBookingType(type) {
  return type === "rental" || rentalBookingTypes.some(({ slug }) => slug === type);
}

export function isFreeMeetingPricing(type, priceUnit) {
  return priceUnit === "free" && !isRentalBookingType(type);
}

export function normalizeBookingPriceUnit(priceUnit, type) {
  if (isFreeMeetingPricing(type, priceUnit)) return "free";
  return priceUnit === "minute" || priceUnit === "hour" ? priceUnit : "appointment";
}

export function meetingDurationOptions(minimumMinutes, maximumMinutes) {
  const minimum = Math.min(MAX_MEETING_DURATION_MINUTES, Math.max(15, Math.trunc(Number(minimumMinutes)) || 30));
  const maximum = Math.max(minimum, Math.min(MAX_MEETING_DURATION_MINUTES, Math.trunc(Number(maximumMinutes)) || minimum));
  const options = [minimum];
  for (let minutes = minimum + 15; minutes < maximum; minutes += 15) {
    options.push(minutes);
  }
  if (maximum > minimum) options.push(maximum);
  return options;
}

export function bookingRateUnit(type) {
  if (!isRentalBookingType(type)) return "booking";
  if (MONTHLY_TYPES.has(type)) return "month";
  if (NIGHTLY_TYPES.has(type)) return "night";
  return "day";
}

export function normalizeRentalRateUnit(unit, type = "rental") {
  return rentalRateUnitOptions.some((option) => option.value === unit)
    ? unit
    : bookingRateUnit(type);
}

export function bookingRateLabel(type, selectedUnit = "") {
  const unit = isRentalBookingType(type)
    ? normalizeRentalRateUnit(selectedUnit, type)
    : bookingRateUnit(type);
  return rentalRateUnitOptions.find((option) => option.value === unit)?.label || "Booking";
}

export function bookingTypeLabel(type) {
  if (type === "rental") return "Rental stay";
  return bookingTypeOptions.find(({ value }) => value === type)?.label || "Rental";
}

export function normalizeBookingType(type) {
  return type === "rental" || bookingTypeOptions.some(({ value }) => value === type) ? type : "appointment";
}

export function rentalUnitsBetween(startDate, endDate, unit) {
  if (!startDate || !endDate) return 0;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  const days = Math.round((end - start) / 86400000);
  const periodDays = unit === "week" ? 7 : unit === "month" ? 30 : unit === "year" ? 365 : 1;
  return Math.ceil(days / periodDays);
}
