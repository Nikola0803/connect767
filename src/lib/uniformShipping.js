export const UNIFORM_SHIPPING_COUNTRIES = [
  {
    label: "North America",
    countries: [
      ["US", "United States"],
      ["CA", "Canada"],
      ["MX", "Mexico"],
    ],
  },
  {
    label: "Caribbean",
    countries: [
      ["AI", "Anguilla"], ["AG", "Antigua and Barbuda"], ["AW", "Aruba"],
      ["BS", "Bahamas"], ["BB", "Barbados"], ["BQ", "Bonaire, Sint Eustatius and Saba"],
      ["VG", "British Virgin Islands"], ["KY", "Cayman Islands"], ["CU", "Cuba"],
      ["CW", "Curaçao"], ["DM", "Dominica"], ["DO", "Dominican Republic"],
      ["GD", "Grenada"], ["GP", "Guadeloupe"], ["HT", "Haiti"],
      ["JM", "Jamaica"], ["MQ", "Martinique"], ["MS", "Montserrat"],
      ["PR", "Puerto Rico"], ["BL", "Saint Barthélemy"], ["KN", "Saint Kitts and Nevis"],
      ["LC", "Saint Lucia"], ["MF", "Saint Martin"], ["VC", "Saint Vincent and the Grenadines"],
      ["SX", "Sint Maarten"], ["TT", "Trinidad and Tobago"], ["TC", "Turks and Caicos Islands"],
      ["VI", "U.S. Virgin Islands"],
    ],
  },
];

const NORTH_AMERICA = new Set(UNIFORM_SHIPPING_COUNTRIES[0].countries.map(([code]) => code));
const CARIBBEAN = new Set(UNIFORM_SHIPPING_COUNTRIES[1].countries.map(([code]) => code));
const NORTH_AMERICA_TIERS = [
  [50, 450, "50+ units"],
  [0, 300, "under 50 units"],
];
const READY_MADE_CARIBBEAN_TIERS = [
  [51, 800, "more than 50 units"],
  [22, 600, "22–50 units"],
  [0, 450, "10–21 units"],
];

function publishedQuantityRanges(tiers) {
  return tiers.map(([minimum, amount], index) => ({
    minimum: Math.max(1, minimum),
    maximum: index === 0 ? undefined : tiers[index - 1][0] - 1,
    amount,
  })).reverse();
}

export const READY_MADE_UNIFORM_SHIPPING_RATES = [
  { ...UNIFORM_SHIPPING_COUNTRIES[0], tiers: publishedQuantityRanges(NORTH_AMERICA_TIERS) },
  { ...UNIFORM_SHIPPING_COUNTRIES[1], tiers: publishedQuantityRanges(READY_MADE_CARIBBEAN_TIERS) },
];

export const DOMINICA_PICKUP_FEE_USD = 60;

export function uniformShippingRate(country, unitCount, fulfillmentMethod = "shipping", checkoutType = "custom") {
  const code = String(country || "").trim().toUpperCase();
  const units = Math.max(0, Math.floor(Number(unitCount) || 0));
  if (fulfillmentMethod === "local-pickup") {
    if (code !== "DM") return null;
    return {
      zone: "local-pickup",
      zoneLabel: "Dominica",
      amount: DOMINICA_PICKUP_FEE_USD,
      rangeLabel: "local pickup",
      label: "Dominica pickup service · US$60.00",
    };
  }
  if (NORTH_AMERICA.has(code)) {
    const [, amount, rangeLabel] = NORTH_AMERICA_TIERS.find(([minimum]) => units >= minimum);
    return {
      zone: "north-america",
      zoneLabel: "North America",
      amount,
      label: `North America uniform shipping · ${rangeLabel}`,
    };
  }
  if (CARIBBEAN.has(code)) {
    const tiers = checkoutType === "ready-made"
      ? READY_MADE_CARIBBEAN_TIERS
      : [
          [51, 1000, "more than 50 units"],
          [31, 750, "31–50 units"],
          [22, 650, "22–30 units"],
          [10, 500, "10–21 units"],
          [0, 450, "under 10 units"],
        ];
    const [, amount, rangeLabel] = tiers.find(([minimum]) => units >= minimum);
    return {
      zone: "caribbean",
      zoneLabel: "Caribbean",
      amount,
      rangeLabel,
      label: `Caribbean uniform shipping · ${rangeLabel}`,
    };
  }
  return null;
}

