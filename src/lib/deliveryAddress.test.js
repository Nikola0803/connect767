import { describe, expect, it } from "vitest";
import { deliveryAddressMapUrl, deliveryAddressSnapshot, deliveryAddressUsesPostalCode, deliveryPhoneValid } from "./deliveryAddress";

describe("delivery address review", () => {
  it("requires usable contact digits while accepting local and international formats", () => {
    expect(deliveryPhoneValid("Call buyer")).toBe(false);
    expect(deliveryPhoneValid("123-456")).toBe(false);
    expect(deliveryPhoneValid("555-0100")).toBe(true);
    expect(deliveryPhoneValid("+1 (767) 555-0100")).toBe(true);
  });

  it("keeps the complete reviewed delivery details while omitting an inapplicable postcode", () => {
    expect(deliveryAddressSnapshot({
      firstName: " Maya ",
      lastName: " James ",
      address1: " Hillside Road ",
      address2: " Unit 2 ",
      city: " Roseau ",
      country: "dm",
      postcode: "old postcode",
      phone: " +1 767 555 0100 ",
      landmark: " Across from the community center ",
      deliveryInstructions: " Ring the bell.\nUse the side entrance. ",
    }, " buyer@example.com ")).toMatchObject({
      firstName: "Maya",
      lastName: "James",
      address1: "Hillside Road",
      address2: "Unit 2",
      city: "Roseau",
      country: "DM",
      postcode: "",
      phone: "+1 767 555 0100",
      landmark: "Across from the community center",
      deliveryInstructions: "Ring the bell.\nUse the side entrance.",
      email: "buyer@example.com",
    });
    expect(deliveryAddressUsesPostalCode("DM")).toBe(false);
    expect(deliveryAddressUsesPostalCode("US")).toBe(true);
    expect(deliveryAddressUsesPostalCode("CA")).toBe(true);
  });

  it("encodes only the street-level destination in a Google Maps Search URL", () => {
    const address = deliveryAddressSnapshot({
      firstName: "Maya",
      phone: "7675550100",
      address1: "3 Té Ròz & Hillside #4",
      address2: "Private unit",
      city: "Roseau",
      state: "Saint George",
      country: "DM",
      landmark: "Private landmark",
      deliveryInstructions: "Private instructions",
    }, "buyer@example.com");
    const url = new URL(deliveryAddressMapUrl(address));

    expect(url.origin + url.pathname).toBe("https://www.google.com/maps/search/");
    expect(url.searchParams.get("api")).toBe("1");
    expect(url.searchParams.get("query")).toBe("3 Té Ròz & Hillside #4, Roseau, Saint George, Dominica");
    expect([...url.searchParams.keys()]).toEqual(["api", "query"]);
    expect(url.hash).toBe("");
  });
});
