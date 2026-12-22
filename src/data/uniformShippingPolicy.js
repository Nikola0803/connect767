import { READY_MADE_UNIFORM_SHIPPING_RATES } from "../lib/uniformShipping.js";

export const uniformShippingPolicy = {
  anchor: "ready-made-uniform-shipping",
  title: "Pre-designed uniform shipping",
  body: "Delivery charges are in US dollars per order. The rate is based on the number of pre-designed uniform kits and supporter jerseys in the order. Product minimums still apply. Production and delivery times vary by design and destination.",
  regions: READY_MADE_UNIFORM_SHIPPING_RATES,
};

export function uniformShippingTierLabel({ minimum, maximum, amount }) {
  const units = maximum === undefined ? `${minimum}+` : `${minimum}–${maximum}`;
  return `${units} units · US$${amount.toFixed(2)}`;
}
