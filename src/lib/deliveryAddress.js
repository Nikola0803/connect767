import { UNIFORM_SHIPPING_COUNTRIES } from "./uniformShipping";

const countryNames = new Map(UNIFORM_SHIPPING_COUNTRIES.flatMap(({ countries }) => countries));
// Supported destinations without ordinary postal codes. Keep optional codes
// available elsewhere and leave country-specific carrier checks in place.
const noPostalCode = new Set(["AG", "AW", "BQ", "BS", "CW", "DM", "GD", "SX"]);
const normalizedText = (value) => String(value ?? "").trim();

export function deliveryAddressUsesPostalCode(country) {
  return !noPostalCode.has(normalizedText(country).toUpperCase());
}

export function deliveryPhoneValid(phone) {
  return normalizedText(phone).replace(/\D/g, "").length >= 7;
}

export function deliveryAddressSnapshot(shipping, email) {
  const country = normalizedText(shipping.country).toUpperCase();
  return {
    firstName: normalizedText(shipping.firstName),
    lastName: normalizedText(shipping.lastName),
    company: normalizedText(shipping.company),
    address1: normalizedText(shipping.address1),
    address2: normalizedText(shipping.address2),
    city: normalizedText(shipping.city),
    state: normalizedText(shipping.state),
    postcode: deliveryAddressUsesPostalCode(country) ? normalizedText(shipping.postcode) : "",
    country,
    phone: normalizedText(shipping.phone),
    landmark: normalizedText(shipping.landmark),
    deliveryInstructions: normalizedText(shipping.deliveryInstructions),
    email: normalizedText(email),
  };
}

export function deliveryCountryName(country) {
  return countryNames.get(country) || country;
}

export function deliveryAddressMapUrl(address) {
  const parts = [
    address.address1,
    address.city,
    address.state,
    address.postcode,
    deliveryCountryName(address.country),
  ].filter(Boolean);
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api", "1");
  url.searchParams.set("query", parts.join(", "));
  return url.href;
}
