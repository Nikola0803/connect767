import { describe, expect, it } from "vitest";
import {
  contactEmailForNextStep,
  hasCompleteListingLocation,
  listingLocationFields,
  listingLocationParts,
  listingLocationValue,
  listingSubmissionConfirmation,
  missingBusinessRequiredFieldIds,
  savedBookingSelection,
  savedIndustrySelection,
  savedSellProductsSelection,
} from "./AddListingPage";

describe("listing submission confirmation", () => {
  it.each([
    ["free", "publish", undefined, "Listing published"],
    ["free", "pending", undefined, "Listing submitted"],
    ["classified", "draft", undefined, "Listing saved"],
    ["classified", "publish", "paid", "Listing published"],
    ["classified", "pending", "paid", "Payment received"],
    ["classified", undefined, "paid", "Payment received"],
  ])("uses the server outcome for a %s listing (%s, %s)", (tier, listingStatus, paymentStatus, title) => {
    const confirmation = listingSubmissionConfirmation({ tier, listingStatus, paymentStatus });
    expect(confirmation.title).toBe(title);
    expect(confirmation.message.includes("live in the directory")).toBe(listingStatus === "publish");
  });
});

describe("contactEmailForNextStep", () => {
  it("copies the new account email into a blank contact email", () => {
    expect(contactEmailForNextStep("", "owner@example.com", "")).toBe("owner@example.com");
  });

  it("uses the authenticated account email when no new account is being created", () => {
    expect(contactEmailForNextStep("", "", "member@example.com")).toBe("member@example.com");
  });

  it("preserves an explicitly entered contact email", () => {
    expect(contactEmailForNextStep("contact@example.com", "owner@example.com", "member@example.com")).toBe("contact@example.com");
  });
});

describe("savedIndustrySelection", () => {
  it("prefers the authenticated owner's exact saved industry", () => {
    const publicListing = { id: 42, slug: "island-accounting", categorySlug: "services" };
    const ownedListings = [{
      id: 42,
      slug: "island-accounting",
      industrySlug: "accounting-and-bookkeeping",
    }];

    expect(savedIndustrySelection(publicListing, ownedListings)).toBe(
      "accounting-and-bookkeeping",
    );
  });

  it("recovers the industry from legacy owner category labels", () => {
    expect(
      savedIndustrySelection(
        { id: 42, categorySlug: "services" },
        [{ id: 42, category: "Services, Accounting & Bookkeeping" }],
      ),
    ).toBe("accounting-and-bookkeeping");
  });
});

describe("missingBusinessRequiredFieldIds", () => {
  it("flags Industry and every other mandatory business field", () => {
    expect(missingBusinessRequiredFieldIds({})).toEqual([
      "businessName",
      "category",
      "priceTier",
      "yearsExperience",
      "description",
      "locationArea",
      "locationCountry",
    ]);
  });

  it("accepts a canonical saved industry slug", () => {
    expect(
      missingBusinessRequiredFieldIds({
        businessName: "Island Accounting",
        category: "accounting-and-bookkeeping",
        priceTier: "$$",
        yearsExperience: "7",
        description: "Accounting services",
        location: "Roseau, Saint George Parish, Dominica",
      }),
    ).toEqual([]);
  });

  it.each([
    ["no degree information", "", "", []],
    ["a degree type alone", "", "Nursing", []],
    ["a complete degree", "Bachelor's Degree", "Nursing", []],
    ["a degree level alone", "Bachelor's Degree", "", ["degreeType"]],
    ["a degree level with a whitespace-only degree type", "Bachelor's Degree", "  ", ["degreeType"]],
  ])("validates %s", (_example, education, degreeType, missingFields) => {
    expect(missingBusinessRequiredFieldIds({
      businessName: "Island Accounting",
      category: "accounting-and-bookkeeping",
      priceTier: "$$",
      yearsExperience: "7",
      description: "Accounting services",
      location: "Roseau, Dominica",
      education,
      degreeType,
    })).toEqual(missingFields);
  });

  it("rejects a country-only location and accepts an area with country", () => {
    const required = {
      businessName: "Island Accounting",
      category: "accounting-and-bookkeeping",
      priceTier: "$$",
      yearsExperience: "7",
      description: "Accounting services",
    };

    expect(missingBusinessRequiredFieldIds({ ...required, location: "United States" })).toContain("locationCountry");
    expect(missingBusinessRequiredFieldIds({ ...required, location: "Roseau, Dominica" })).not.toContain("location");
  });

  it("requires both structured location fields when the new form is used", () => {
    const required = {
      businessName: "Island Accounting",
      category: "accounting-and-bookkeeping",
      priceTier: "$$",
      yearsExperience: "7",
      description: "Accounting services",
      location: "Dominica",
      locationArea: "",
      locationCountry: "Dominica",
    };

    expect(missingBusinessRequiredFieldIds(required)).toContain("locationArea");
    expect(missingBusinessRequiredFieldIds({ ...required, locationArea: "Roseau" })).toEqual([]);
  });
});

describe("listing location validation", () => {
  it("requires city/state/parish and country", () => {
    expect(hasCompleteListingLocation("United States")).toBe(false);
    expect(hasCompleteListingLocation("Houston, United States")).toBe(true);
    expect(hasCompleteListingLocation("Houston, Harris County, United States")).toBe(true);
  });

  it("preserves additional regional detail between city and country", () => {
    expect(listingLocationParts("Houston, Harris County, Texas, United States")).toEqual({
      city: "Houston",
      region: "Harris County, Texas",
      country: "United States",
    });
  });

  it("splits legacy locations into the two form fields and recombines them for storage", () => {
    expect(listingLocationFields("Roseau, Saint George Parish, Dominica")).toEqual({
      area: "Roseau, Saint George Parish",
      country: "Dominica",
    });
    expect(listingLocationValue("Roseau, Saint George Parish", "Dominica")).toBe(
      "Roseau, Saint George Parish, Dominica",
    );
  });
});

describe("savedSellProductsSelection", () => {
  it("prefers the authenticated owner's saved storefront choice", () => {
    const publicListing = { id: 42, slug: "james-local-fruits", sellProducts: false };
    const ownedListings = [
      { id: 42, slug: "james-local-fruits", sellProducts: true },
    ];

    expect(savedSellProductsSelection(publicListing, ownedListings)).toBe(true);
  });

  it("falls back to the public listing when owner data is unavailable", () => {
    expect(savedSellProductsSelection({ id: 42, sellProducts: true }, [])).toBe(true);
  });
});

describe("savedBookingSelection", () => {
  it("prefers the authenticated owner's saved booking choice", () => {
    const publicListing = { id: 42, slug: "james-local-fruits", bookingEnabled: false };
    const ownedListings = [
      { id: 42, slug: "james-local-fruits", bookingEnabled: true },
    ];

    expect(savedBookingSelection(publicListing, ownedListings)).toBe(true);
  });

  it("falls back to the public listing when owner data is unavailable", () => {
    expect(savedBookingSelection({ id: 42, bookingEnabled: true }, [])).toBe(true);
  });
});
