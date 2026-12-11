import { describe, expect, it } from "vitest";
import {
  createListingSearchText,
  listingMatchesBookingAvailability,
  listingMatchesSearch,
  normalizeListingSearchValue,
} from "./listingSearch";
import { mapListingCpt } from "./mappers";

describe("listing profile search", () => {
  const listing = {
    title: "Café Créole",
    description: "Island cooking and private catering",
    tags: ["local food", "chef"],
    amenities: ["Wheelchair accessible"],
    hours: ["Mon–Sat 9am–6pm"],
    contact: {
      phone: "767-555-0199",
      email: "hello@example.dm",
    },
    reviews: [{ name: "Amara", text: "Wonderful cassava bread" }],
    attributes: { parish: "Saint George", experience: 12 },
  };

  it("indexes nested text, numbers, characters, and profile attributes", () => {
    const searchText = createListingSearchText(listing);

    expect(searchText).toContain("767-555-0199");
    expect(searchText).toContain("hello@example.dm");
    expect(searchText).toContain("wheelchair accessible");
    expect(searchText).toContain("wonderful cassava bread");
    expect(searchText).toContain("saint george");
    expect(searchText).toContain("12");
  });

  it("matches every term across different profile fields", () => {
    const indexed = { ...listing, searchText: createListingSearchText(listing) };
    expect(listingMatchesSearch(indexed, "chef Saint George")).toBe(true);
    expect(listingMatchesSearch(indexed, "cassava 767-555")).toBe(true);
    expect(listingMatchesSearch(indexed, "chef Portsmouth")).toBe(false);
  });

  it("matches accented text when visitors type plain characters", () => {
    const indexed = { ...listing, searchText: createListingSearchText(listing) };
    expect(normalizeListingSearchValue("Créole")).toBe("creole");
    expect(listingMatchesSearch(indexed, "cafe creole")).toBe(true);
  });

  it.each([
    ["music-artiste", ["music artist", "singer", "vocalist"], "disc jockey"],
    ["dj-services", ["deejay", "disc jockey"], "vocalist"],
    ["mechanic", ["auto mechanic", "auto repair", "car mechanic", "vehicle repair"], "vocalist"],
  ])("finds WordPress listings with industry %s by their search aliases", (industrySlug, aliases, unrelatedAlias) => {
    const mapped = mapListingCpt({
      id: 74,
      slug: "roseau-featured-profile",
      title: { rendered: "Roseau Featured Profile" },
      acf: { category_slug: industrySlug, description: "Available for private celebrations" },
    });

    expect(mapped).toMatchObject({ categorySlug: "services", industrySlug });
    for (const alias of aliases) {
      expect(listingMatchesSearch(mapped, `${alias} roseau`)).toBe(true);
    }
    expect(listingMatchesSearch(mapped, unrelatedAlias)).toBe(false);
    expect(listingMatchesSearch(mapped, `${aliases[0]} portsmouth`)).toBe(false);
  });

  it("limits booking views to listings with booking options enabled", () => {
    expect(listingMatchesBookingAvailability({ bookingEnabled: true }, true)).toBe(true);
    expect(listingMatchesBookingAvailability({ bookingEnabled: false }, true)).toBe(false);
    expect(listingMatchesBookingAvailability({ bookingEnabled: false }, false)).toBe(true);
  });
});
