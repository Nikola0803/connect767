import { describe, expect, it } from "vitest";
import { listingDescriptionError } from "../lib/listingDescription";
import {
  accountFromVisibleControls,
  hasCompleteListingLocation,
  listingLocationFields,
  listingLocationParts,
  listingLocationValue,
  listingSubmissionConfirmation,
  missingBusinessRequiredFieldIds,
  prefillListingFromAccount,
  savedBookingSelection,
  savedIndustrySelection,
  savedSellProductsSelection,
} from "./AddListingPage";

describe("mobile account autofill", () => {
  it("uses values visibly autofilled by an in-app browser even when React state is stale", () => {
    document.body.innerHTML = `
      <input id="accountName" value="Loccedinbyalii">
      <input id="accountEmail" value="loccedinbyalii@gmail.com">
      <input id="accountPassword" value="MobilePass123!">
      <input id="accountConfirmPassword" value="MobilePass123!">
      <input id="accountTerms" type="checkbox" checked>
    `;

    expect(accountFromVisibleControls({
      name: "",
      email: "",
      password: "",
      confirmPassword: "",
      agree: false,
    })).toEqual({
      name: "Loccedinbyalii",
      email: "loccedinbyalii@gmail.com",
      password: "MobilePass123!",
      confirmPassword: "MobilePass123!",
      agree: true,
    });
  });

  it("keeps the saved values after the account controls are unmounted on later steps", () => {
    const account = {
      name: "Loccedinbyalii",
      email: "loccedinbyalii@gmail.com",
      password: "MobilePass123!",
      confirmPassword: "MobilePass123!",
      agree: true,
    };
    document.body.innerHTML = "";
    expect(accountFromVisibleControls(account)).toBe(account);
  });
});

describe("listing submission confirmation", () => {
  it.each(["free", "classified"])("distinguishes a queued %s publication from a live or unpaid listing", (tier) => {
    const receipt = listingSubmissionConfirmation({
      tier, listingStatus: "draft", paymentStatus: tier === "classified" ? "paid" : undefined,
      publicationPending: true,
    });
    expect(receipt.title).toBe(tier === "classified" ? "Payment received" : "Listing received");
    expect(receipt.message).toContain("retry publication automatically");
  });

  it("shows the active Free plan after postponing a published upgrade", () => {
    expect(listingSubmissionConfirmation({ isEditing: true, tier: "classified", listingStatus: "publish", paymentStatus: "unpaid" })).toEqual({
      title: "Changes saved",
      message: "Your Free listing stays live until payment is confirmed.",
    });
    expect(listingSubmissionConfirmation({ isEditing: true, tier: "classified", listingStatus: "publish", paymentStatus: "paid" }).title).toBe("Listing upgraded");
  });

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

describe("prefillListingFromAccount", () => {
  const account = { name: " Jordan Example ", email: " owner@example.com " };

  it("fills a blank listing name and contact email from the account", () => {
    expect(prefillListingFromAccount({ businessName: "", email: " ", tier: "free" }, account)).toEqual({
      businessName: "Jordan Example", email: "owner@example.com", tier: "free",
    });
  });

  it("keeps the edited listing name and fills a blank contact email", () => {
    expect(prefillListingFromAccount({ businessName: "Island Design", email: "" }, account)).toEqual({
      businessName: "Island Design", email: "owner@example.com",
    });
  });

  it("keeps the saved contact email and fills a blank listing name", () => {
    expect(prefillListingFromAccount({ businessName: "", email: "contact@example.com" }, account)).toEqual({
      businessName: "Jordan Example", email: "contact@example.com",
    });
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
        description: "We provide accounting services. We also help with payroll.",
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
      description: "We provide accounting services. We also help with payroll.",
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
      description: "We provide accounting services. We also help with payroll.",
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
      description: "We provide accounting services. We also help with payroll.",
      location: "Dominica",
      locationArea: "",
      locationCountry: "Dominica",
    };

    expect(missingBusinessRequiredFieldIds(required)).toContain("locationArea");
    expect(missingBusinessRequiredFieldIds({ ...required, locationArea: "Roseau" })).toEqual([]);
  });
});

describe("listingDescriptionError", () => {
  it("requires two complete sentences without counting titles, decimals, or punctuation alone", () => {
    expect(listingDescriptionError("Dr. Joseph charges $10.50 per session. !!!")).toBeTruthy();
    expect(listingDescriptionError("We offer lessons. We also provide transportation")).toBeTruthy();
    expect(listingDescriptionError("Dr. Joseph offers music lessons. Ready to book?")).toBe("");
  });

  it("allows existing descriptions on the edit form", () => {
    expect(listingDescriptionError("Accounting services", false)).toBe("");
    expect(listingDescriptionError("  ", false)).toBeTruthy();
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
