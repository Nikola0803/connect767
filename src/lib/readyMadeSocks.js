import { normalizeReadyMadeCategory } from "./readyMadeMinimums";

const sockCategories = new Set(["soccer", "goalkeeper"]);

export function readyMadeSocksRequired(item) {
  return item.readyMade && sockCategories.has(normalizeReadyMadeCategory(item.uniformCategory));
}

export function readyMadeSockDisclosure(item) {
  const inclusion = item.uniformSocksIncluded === true ? "Socks included."
    : item.uniformSocksIncluded === false ? "Socks excluded." : "Sock inclusion is unconfirmed.";
  return normalizeReadyMadeCategory(item.uniformCategory) === "basketball"
    ? "No sock selection required. " + inclusion
    : inclusion;
}
