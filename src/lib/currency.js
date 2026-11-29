export const USD_DISCLOSURE = "All prices are listed in USD.";

export function formatUsd(amount, { decimals = 2, suffix = true } = {}) {
  const value = Number(amount || 0);
  const formatted = `$${value.toFixed(decimals)}`;
  return suffix ? `${formatted} USD` : formatted;
}

export function formatUsdCents(cents, options) {
  return formatUsd(Number(cents || 0) / 100, options);
}
