export function dominicaCheckoutOptions(items, country = "") {
  const marketEligible = items.length > 0
    && (!country || country === "DM")
    && items.every((item) => item.storeAvailability !== "united_states");
  return {
    payInPerson: marketEligible,
    pickup: marketEligible && items.some((item) => item.readyMade || item.needsShipping !== false),
  };
}
