const STORE_COUNTRY_KEY = "c767_store_country";

export const STORE_COUNTRIES = {
  US: {
    code: "US",
    name: "United States",
    flagSrc: "/flags/us.svg",
    currency: "USD",
    symbol: "$",
    usdRate: 1,
  },
  DM: {
    code: "DM",
    name: "Dominica",
    flagSrc: "/flags/dm.svg",
    currency: "XCD",
    symbol: "EC$",
    usdRate: 2.7,
  },
};

export function getStoreCountryCode() {
  if (typeof window === "undefined") return "US";
  try {
    const saved = window.localStorage.getItem(STORE_COUNTRY_KEY);
    return STORE_COUNTRIES[saved] ? saved : "US";
  } catch {
    return "US";
  }
}

export function setStoreCountryCode(code) {
  if (!STORE_COUNTRIES[code] || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_COUNTRY_KEY, code);
  } catch {
    // The preference remains US when storage is unavailable.
  }
}

export function getStoreCountry() {
  return STORE_COUNTRIES[getStoreCountryCode()];
}

export function getCurrencyDisclosure() {
  const store = getStoreCountry();
  return store.currency === "XCD"
    ? "Prices shown in XCD for reference. Payments are processed in USD at US$1.00 = EC$2.70."
    : "All prices are listed in USD.";
}

export function formatUsd(amount, { decimals = 2, suffix = true } = {}) {
  const store = getStoreCountry();
  const value = Number(amount || 0) * store.usdRate;
  const formatted = `${store.symbol}${value.toFixed(decimals)}`;
  return suffix ? `${formatted} ${store.currency}` : formatted;
}

export function formatUsdCents(cents, options) {
  return formatUsd(Number(cents || 0) / 100, options);
}
