export const rosterSizes = ["XS", "S", "M", "L", "XL", "2XL", "3XL"];

export function validRosterQuantity(value) {
  return (typeof value === "string" || typeof value === "number") && /^[1-9][0-9]?$/.test(String(value));
}

export const rosterQuantityHint = "Enter a whole quantity from 1 to 99. Split larger quantities across rows.";
