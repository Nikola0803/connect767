import { describe, it, expect } from "vitest";
import {
  decodeEntities,
  mapWcProduct,
  mapWcCategory,
  mapListingCpt,
  mapListingDetail,
  mapWpPost,
  mapProductTypeCpt,
} from "./mappers";

describe("decodeEntities", () => {
  it("decodes HTML entities the way WP REST responses encode them", () => {
    expect(decodeEntities("Accounting &amp; Bookkeeping")).toBe("Accounting & Bookkeeping");
    expect(decodeEntities("Caf&#233;")).toBe("Café");
  });

  it("is safe against a script-tag payload — never creates real elements", () => {
    // Uses a <textarea> internally specifically so this can't execute;
    // asserting the entity comes back as inert text is the point of the test.
    const result = decodeEntities("&lt;img src=x onerror=alert(1)&gt;");
    expect(result).toBe("<img src=x onerror=alert(1)>");
  });

  it("passes through a plain string with nothing to decode", () => {
    expect(decodeEntities("Plain text")).toBe("Plain text");
  });

  it("handles empty/undefined input without throwing", () => {
    expect(decodeEntities()).toBe("");
    expect(decodeEntities("")).toBe("");
  });
});

describe("mapWcProduct", () => {
  it("maps a simple WooCommerce product", () => {
    const wc = {
      id: 12,
      slug: "classic-tee",
      name: "Classic Tee",
      description: "<p>Soft cotton with a relaxed fit.</p>",
      categories: [{ name: "Apparel", slug: "apparel" }],
      price: "24.99",
      regular_price: "29.99",
      on_sale: true,
      average_rating: "4.5",
      rating_count: 12,
      tags: [{ name: "Cotton" }],
      images: [{ src: "https://example.com/tee.jpg" }],
      stock_status: "instock",
      type: "simple",
      featured: true,
      menu_order: 4,
      date_created: "2026-10-20T10:00:00-04:00",
    };
    const mapped = mapWcProduct(wc);
    expect(mapped).toMatchObject({
      id: 12,
      slug: "classic-tee",
      title: "Classic Tee",
      description: "Soft cotton with a relaxed fit.",
      category: "Apparel",
      price: 24.99,
      originalPrice: 29.99,
      image: "https://example.com/tee.jpg",
      inStock: true,
      type: "simple",
      featured: true,
      menuOrder: 4,
      dateCreated: "2026-10-20T10:00:00-04:00",
    });
    expect(mapped.gallery).toMatchObject([
      { src: "https://example.com/tee.jpg", alt: "Classic Tee" },
    ]);
    expect(mapped.categories).toEqual([{ name: "Apparel", slug: "apparel" }]);
  });

  it("maps ready-made uniform commerce metadata", () => {
    const mapped = mapWcProduct({
      id: 99,
      slug: "ready-cricket-kit",
      name: "Ready Cricket Kit",
      price: "40",
      ready_made: true,
      uniform_category: "cricket",
      minimum_order_quantity: 20,
    });

    expect(mapped).toMatchObject({
      readyMade: true,
      uniformCategory: "cricket",
      minimumOrderQuantity: 20,
    });
  });

  it("preserves explicit shipping requirements for products and individual variations", () => {
    const mapped = mapWcProduct({
      id: 12,
      name: "Digital edition",
      needs_shipping: false,
      variations: [{ id: 13, needs_shipping: false }, { id: 14, needs_shipping: true }, { id: 15 }],
    });
    expect(mapped.needsShipping).toBe(false);
    expect(mapped.variations.map((variation) => variation.needsShipping)).toEqual([false, true, true]);
    expect(mapWcProduct({ id: 16, name: "Legacy product" }).needsShipping).toBe(true);
  });

  it("retains every assigned product category and ignores Uncategorized when real categories exist", () => {
    const mapped = mapWcProduct({
      id: 15,
      name: "Biker Shorts",
      categories: [
        { name: "Activewear", slug: "activewear" },
        { name: "Leggings", slug: "leggings" },
        { name: "Shorts", slug: "shorts" },
        { name: "Uncategorized", slug: "uncategorized" },
      ],
    });

    expect(mapped.categories).toEqual([
      { name: "Activewear", slug: "activewear" },
      { name: "Leggings", slug: "leggings" },
      { name: "Shorts", slug: "shorts" },
    ]);
    expect(mapped.category).toBe("Activewear");
    expect(mapped.categorySlug).toBe("activewear");
  });

  it("preserves paragraph breaks from WooCommerce product descriptions", () => {
    const mapped = mapWcProduct({
      id: 14,
      name: "Casual Slippers",
      description: "<p>Order one size up.</p><p>These are men's slippers.</p>",
    });

    expect(mapped.description).toBe("Order one size up.\n\nThese are men's slippers.");
  });

  it("separates a textual WooCommerce size guide from the product description", () => {
    const mapped = mapWcProduct({
      id: 18,
      name: "Classic Hoodie",
      description:
        "<p>Soft fleece hoodie.</p><h3>Size guide</h3><table><tr><th>Size</th><th>S</th><th>M</th></tr><tr><td>Chest (inches)</td><td>34</td><td>38</td></tr></table>",
    });

    expect(mapped.description).toBe("Soft fleece hoodie.");
    expect(mapped.sizeGuideText).toContain("Size guide");
    expect(mapped.sizeGuideText).toContain("Chest (inches)\t34\t38");
  });

  it("maps an image-based size chart separately from the product gallery", () => {
    const mapped = mapWcProduct({
      id: 19,
      name: "Training Top",
      images: [
        { src: "top.jpg" },
        { src: "chart.jpg", alt: "Measurements", width: 600, height: 200, is_size_chart: true },
      ],
      size_chart: {
        src: "chart.jpg",
        alt: "Measurements",
        width: 600,
        height: 200,
        is_size_chart: true,
      },
    });

    expect(mapped.sizeChart).toMatchObject({ src: "chart.jpg", isSizeChart: true });
    expect(mapped.gallery[1]).toMatchObject({ src: "chart.jpg", width: 600, height: 200 });
  });

  it("keeps every unique WooCommerce product-gallery image", () => {
    const mapped = mapWcProduct({
      id: 13,
      name: "Gallery Tee",
      images: [
        { src: "https://example.com/front.jpg", alt: "Front view" },
        { src: "https://example.com/back.jpg", alt: "Back view" },
        { src: "https://example.com/front.jpg", alt: "Duplicate front" },
      ],
    });

    expect(mapped.image).toBe("https://example.com/front.jpg");
    expect(mapped.gallery).toMatchObject([
      { src: "https://example.com/front.jpg", alt: "Front view" },
      { src: "https://example.com/back.jpg", alt: "Back view" },
    ]);
  });

  it("only reports an originalPrice when actually on sale", () => {
    const wc = { id: 1, name: "Item", price: "10", regular_price: "10", on_sale: false };
    expect(mapWcProduct(wc).originalPrice).toBeNull();
  });

  it("normalizes variation attribute keys for global (pa_) and custom attributes alike", () => {
    const wc = {
      id: 5,
      name: "Hoodie",
      type: "variable",
      attributes: [{ name: "Size", options: ["XL", "Small", "Medium", "Large"] }],
      variations: [
        {
          id: 501,
          attributes: { attribute_pa_size: "Large", attribute_color: "Blue" },
          price: "45",
        },
      ],
    };
    const mapped = mapWcProduct(wc);
    expect(mapped.variations[0].attributes).toEqual({ size: "large", color: "blue" });
    expect(mapped.attributes[0].options).toEqual(["Small", "Medium", "Large", "XL"]);
  });

  it.each([
    [
      "unisex-stay-connected-t-shirt",
      "Black",
      "WhatsAppImage2023-01-19at1.55.11AM.jpg",
    ],
    [
      "unisex-sissarou-t-shirt",
      "Cream",
      "Milkparrot.jpg",
    ],
    [
      "cotton-crew-neck-t-shirts",
      "Blue",
      "174A0524-Edit-scaled-1-scaled.jpg",
    ],
  ])("uses the verified %s color image for %s", (slug, color, expectedFile) => {
    const images = [
      "WhatsAppImage2023-01-19at1.55.11AM.jpg",
      "Milkparrot.jpg",
      "174A0524-Edit-scaled-1-scaled.jpg",
    ].map((file) => ({ src: "https://example.com/" + file }));
    const mapped = mapWcProduct({
      id: 5,
      slug,
      name: "Shirt",
      type: "variable",
      images,
      variations: [
        {
          id: 501,
          attributes: { attribute_color: color, attribute_size: "M" },
          image: "https://example.com/wrong-color.jpg",
          price: "35",
        },
      ],
    });

    expect(mapped.variations[0].image).toBe("https://example.com/" + expectedFile);
  });

  it("defaults stock/purchasable to true when WooCommerce omits the field", () => {
    const mapped = mapWcProduct({ id: 1, name: "Item", price: "5" });
    expect(mapped.inStock).toBe(true);
    expect(mapped.purchasable).toBe(true);
  });

  it("retains inventory limits for simple products and every variation", () => {
    const mapped = mapWcProduct({
      id: 20,
      name: "Biker Shorts",
      type: "variable",
      stock_quantity: 8,
      backorders_allowed: false,
      variations: [
        {
          id: 201,
          attributes: { attribute_size: "L" },
          stock_status: "instock",
          stock_quantity: 1,
          backorders_allowed: false,
          purchasable: true,
          price: "35",
        },
        {
          id: 202,
          attributes: { attribute_size: "XL" },
          stock_status: "instock",
          stock_quantity: 2,
          backorders_allowed: true,
          purchasable: true,
          price: "35",
        },
      ],
    });

    expect(mapped).toMatchObject({ stockQuantity: 8, backordersAllowed: false });
    expect(mapped.variations[0]).toMatchObject({
      id: 201,
      stockQuantity: 1,
      backordersAllowed: false,
    });
    expect(mapped.variations[1]).toMatchObject({
      id: 202,
      stockQuantity: 2,
      backordersAllowed: true,
    });
  });
});

describe("mapWcCategory", () => {
  it("maps name/slug and falls back to a default icon", () => {
    expect(mapWcCategory({ slug: "shoes", name: "Shoes" })).toEqual({
      slug: "shoes",
      label: "Shoes",
      icon: "ri-price-tag-3-line",
    });
  });

  it("uses the ACF icon when present", () => {
    expect(mapWcCategory({ slug: "shoes", name: "Shoes", acf: { icon: "ri-footprint-line" } }).icon).toBe(
      "ri-footprint-line"
    );
  });
});

describe("mapListingCpt", () => {
  it("maps the compact responsive featured-image field without an embed graph", () => {
    const mapped = mapListingCpt({
      id: 98,
      slug: "compact-listing",
      title: "Compact listing",
      acf: {},
      featured_image: {
        url: "https://admin.connect767.com/cover.jpg",
        srcset: "cover-480.jpg 480w, cover-960.jpg 960w",
        sizes: "100vw",
        width: 1600,
        height: 900,
      },
    });

    expect(mapped).toMatchObject({
      image: "https://admin.connect767.com/cover.jpg",
      coverPhoto: "https://admin.connect767.com/cover.jpg",
      coverPhotoSrcSet: "cover-480.jpg 480w, cover-960.jpg 960w",
      coverPhotoWidth: 1600,
      coverPhotoHeight: 900,
    });
  });

  it("preserves the WordPress publication date for newest sorting", () => {
    const mapped = mapListingCpt({
      id: 99,
      slug: "recent-listing",
      title: "Recent listing",
      date: "2026-11-14T08:30:00",
      date_gmt: "2026-11-14T14:30:00",
      acf: {},
    });

    expect(mapped.dateCreated).toBe("2026-11-14T14:30:00");
  });

  it("keeps the listing plan separate from the Featured promotion", () => {
    const classified = mapListingCpt({ id: 1, slug: "a", title: "A", acf: { tier: "Classified" } });
    expect(classified.badgeIcon).toBe("ri-vip-crown-line");

    const featured = mapListingCpt({ id: 2, slug: "b", title: "B", acf: { tier: "Featured" } });
    expect(featured).toMatchObject({ badge: "Free", isFeatured: true });
    expect(featured.badgeIcon).toBe("ri-price-tag-3-line");

    const free = mapListingCpt({ id: 3, slug: "c", title: "C", acf: {} });
    expect(free.badgeIcon).toBe("ri-price-tag-3-line");
    expect(free.badge).toBe("Free");
  });

  it.each([
    ["Classified", "paid", true],
    ["Classified", "unpaid", false],
    ["Classified", "refunded", false],
    ["Classified", "n/a", false],
    ["Free", "paid", false],
  ])("keeps %s / %s membership separate from verification and filters", (tier, payment_status, paidClassified) => {
    const wp = { id: 1, slug: "a", title: "A", acf: { tier, payment_status } };
    for (const map of [mapListingCpt, mapListingDetail]) {
      expect(map(wp)).toMatchObject({ badge: tier, paidClassified, verified: false });
    }
  });

  it("allows a Classified listing to carry an active Featured promotion", () => {
    const listing = mapListingCpt({
      id: 4,
      slug: "both",
      title: "Both",
      acf: { tier: "Classified", featured: true, featured_until: "2999-12-31" },
    });
    expect(listing).toMatchObject({ badge: "Classified", isFeatured: true });
  });

  it("expires a Featured promotion after its end date", () => {
    const listing = mapListingCpt({
      id: 5,
      slug: "expired",
      title: "Expired",
      acf: { tier: "Classified", featured: true, featured_until: "2000-01-01" },
    });
    expect(listing.isFeatured).toBe(false);
  });

  it("maps public booking price and duration without exposing a meeting link", () => {
    const mapped = mapListingCpt({
      id: 4,
      slug: "consultation",
      title: "Consultation",
      booking_timezone: "America/Dominica",
      acf: {
        booking_enabled: "1",
        booking_price_cents: "7500",
        booking_duration_minutes: "60",
        booking_meeting_url: "https://meet.example.com/private",
      },
    });
    expect(mapped.bookingEnabled).toBe(true);
    expect(mapped.bookingPriceCents).toBe(7500);
    expect(mapped.bookingDurationMinutes).toBe(60);
    expect(mapped.bookingTimezone).toBe("America/Dominica");
    expect(mapped).not.toHaveProperty("bookingMeetingUrl");
  });

  it("recovers public seasonal booking fields when ACF omits newer fields", () => {
    const mapped = mapListingCpt({
      id: 1593,
      slug: "jmwa",
      title: "James Local Fruits",
      booking_rate_unit: "night",
      booking_rate_rules: [
        {
          id: "holiday-season",
          label: "Holiday season",
          period: "season",
          startDate: "2026-12-01",
          endDate: "2027-01-31",
          priceCents: 30000,
        },
      ],
      acf: {
        booking_enabled: true,
        booking_type: "long-term-rental-housing",
        booking_price_cents: 20000,
      },
    });

    expect(mapped.bookingRentalRateUnit).toBe("night");
    expect(mapped.bookingRateRules).toEqual([
      expect.objectContaining({
        period: "season",
        startDate: "2026-12-01",
        endDate: "2027-01-31",
        priceCents: 30000,
      }),
    ]);
  });

  it("maps the saved storefront choice back into the listing editor model", () => {
    const enabled = mapListingCpt({
      id: 40,
      slug: "storefront-enabled",
      title: "Storefront Enabled",
      acf: { sell_products: "1" },
    });
    const disabled = mapListingCpt({
      id: 41,
      slug: "storefront-disabled",
      title: "Storefront Disabled",
      acf: { sell_products: "0" },
    });

    expect(enabled.sellProducts).toBe(true);
    expect(disabled.sellProducts).toBe(false);
  });

  it("maps the concise profile information used by directory cards", () => {
    const mapped = mapListingCpt({
      id: 5,
      slug: "island-advisor",
      title: "Island Advisor",
      content: { rendered: "<p>Strategy for growing Dominican businesses.</p>" },
      acf: {
        logo: "https://example.com/logo.png",
        years_experience: "12",
        tags: ["Business strategy", "Mentoring"],
        amenities: ["Virtual appointments"],
      },
      _embedded: {
        "wp:term": [[
          { taxonomy: "listing_category", id: 10, parent: 0, slug: "services", name: "Services" },
          { taxonomy: "listing_category", id: 11, parent: 10, slug: "consulting", name: "Business &amp; Consulting" },
        ]],
      },
    });

    expect(mapped.description).toBe("Strategy for growing Dominican businesses.");
    expect(mapped.parentCategorySlug).toBe("services");
    expect(mapped.industryLabel).toBe("Business & Consulting");
    expect(mapped.logo).toBe("https://example.com/logo.png");
    expect(mapped.yearsExperience).toBe("12");
    expect(mapped.tags).toEqual(["Business strategy", "Mentoring"]);
    expect(mapped.amenities).toEqual(["Virtual appointments"]);
  });

  it("adds the form parent category without rewriting legacy category fields", () => {
    const mapped = mapListingCpt({
      id: 8,
      slug: "island-bookkeeper",
      title: "Island Bookkeeper",
      acf: {},
      _embedded: {
        "wp:term": [[
          {
            taxonomy: "listing_category",
            id: 81,
            parent: 10,
            slug: "accounting-and-bookkeeping",
            name: "Accounting &amp; Bookkeeping",
          },
        ]],
      },
    });

    expect(mapped.parentCategorySlug).toBe("services");
    expect(mapped.industrySlug).toBe("accounting-and-bookkeeping");
  });

  it("uses the authoritative REST hierarchy when embedded terms omit parent IDs", () => {
    const mapped = mapListingCpt({
      id: 9,
      slug: "island-contractor",
      title: "Island Contractor",
      acf: {},
      listing_category_hierarchy: [
        {
          taxonomy: "listing_category",
          id: 91,
          parent: 90,
          slug: "general-contractor",
          name: "General Contractor",
        },
        { taxonomy: "listing_category", id: 90, parent: 0, slug: "services", name: "Services" },
      ],
      _embedded: {
        "wp:term": [[
          {
            taxonomy: "listing_category",
            id: 91,
            slug: "general-contractor",
            name: "General Contractor",
          },
          { taxonomy: "listing_category", id: 90, slug: "services", name: "Services" },
        ]],
      },
    });

    expect(mapped.category).toBe("Services");
    expect(mapped.categorySlug).toBe("services");
    expect(mapped.parentCategorySlug).toBe("services");
    expect(mapped.industrySlug).toBe("general-contractor");
    expect(mapped.industryLabel).toBe("General Contractor");
  });

  it("recovers parent and industry from the stored industry slug when terms are absent", () => {
    const mapped = mapListingCpt({
      id: 10,
      slug: "legacy-nurse",
      title: "Legacy Nurse",
      acf: { category_slug: "nursing-and-caregiving" },
    });

    expect(mapped.category).toBe("Services");
    expect(mapped.categorySlug).toBe("services");
    expect(mapped.parentCategorySlug).toBe("services");
    expect(mapped.parentCategoryLabel).toBe("Services");
    expect(mapped.industrySlug).toBe("nursing-and-caregiving");
    expect(mapped.industryLabel).toBe("Nursing & Caregiving");
  });

  it("keeps the saved industry when a custom profile response exposes it at the top level", () => {
    const mapped = mapListingCpt({
      id: 12,
      slug: "island-accountant",
      title: "Island Accountant",
      industrySlug: "accounting-and-bookkeeping",
      acf: {},
    });

    expect(mapped.parentCategorySlug).toBe("services");
    expect(mapped.industrySlug).toBe("accounting-and-bookkeeping");
    expect(mapped.industryLabel).toBe("Accounting & Bookkeeping");
  });

  it("keeps the parent category distinct from a stale industry category label", () => {
    const mapped = mapListingDetail({
      id: 11,
      slug: "kalinago-tours",
      title: "Kalinago Tours",
      acf: {
        category_slug: "tourism-services",
        category_label: "Tourism Services",
      },
      listing_category_hierarchy: [
        {
          taxonomy: "listing_category",
          id: 111,
          parent: 110,
          slug: "tourism-services",
          name: "Tourism Services",
        },
        {
          taxonomy: "listing_category",
          id: 110,
          parent: 0,
          slug: "services",
          name: "Services",
        },
      ],
    });

    expect(mapped.categoryLabel).toBe("Services");
    expect(mapped.parentCategoryLabel).toBe("Services");
    expect(mapped.industryLabel).toBe("Tourism Services");
  });

  it("advances years of experience from the year in which it was recorded", () => {
    const thisYear = new Date().getUTCFullYear();
    const mapped = mapListingCpt({
      id: 6,
      slug: "experienced-advisor",
      title: "Experienced Advisor",
      acf: {
        years_experience: "12",
        years_experience_as_of_year: String(thisYear - 2),
      },
    });

    expect(mapped.yearsExperience).toBe("14");
  });

  it("strips HTML from a rendered title", () => {
    const mapped = mapListingCpt({ id: 1, slug: "a", title: { rendered: "<strong>Acme</strong> Co" }, acf: {} });
    expect(mapped.title).toBe("Acme Co");
  });

  it("defaults legacy covers to Smart while preserving new explicit choices", () => {
    expect(mapListingCpt({ id: 1, slug: "legacy", title: "Legacy", acf: {} }).coverFit).toBe("smart");
    expect(
      mapListingCpt({ id: 2, slug: "new", title: "New", acf: { cover_fit: "contain" } }).coverFit,
    ).toBe("contain");
    expect(
      mapListingCpt({ id: 3, slug: "bad", title: "Bad", acf: { cover_fit: "stretch" } }).coverFit,
    ).toBe("smart");
    expect(
      mapListingCpt({ id: 4, slug: "legacy-crop", title: "Legacy crop", acf: { cover_fit: "cover" } }).coverFit,
    ).toBe("smart");
    expect(
      mapListingCpt({ id: 5, slug: "cropped", title: "Cropped", featured_image: { url: "/cover.jpg" }, acf: { cover_fit: "manual-cover" } }).coverFit,
    ).toBe("cover");
  });

  it("does not apply the crop of a removed cover to its gallery fallback", () => {
    const listing = mapListingDetail({
      id: 6, slug: "gallery", title: "Gallery",
      acf: { cover_fit: "manual-cover", cover_zoom: 2, gallery: [{ url: "/gallery.jpg" }] },
    });
    expect(listing.image).toBe("/gallery.jpg");
    expect(listing.coverFit).toBe("contain");
  });

  it("indexes nested profile text, media attributes, and visible boolean attributes", () => {
    const mapped = mapListingCpt({
      id: 7,
      slug: "island-guide",
      title: "Island Guide",
      acf: {
        verified: true,
        booking_enabled: "1",
        gallery: [{ url: "https://example.com/waitukubuli.jpg", alt: "Waitukubuli trail guide" }],
        reviews: [{ name: "Élodie", text: "Knowledgeable & friendly" }],
        map_embed_url: "https://maps.example.com/roseau",
      },
    });

    expect(mapped.searchText).toContain("waitukubuli trail guide");
    expect(mapped.searchText).toContain("elodie");
    expect(mapped.searchText).toContain("verified");
    expect(mapped.searchText).toContain("accepts bookings");
    expect(mapped.searchText).toContain("maps.example.com/roseau");
  });
});

describe("mapListingDetail", () => {
  it("does not repeat the featured cover photo in the listing gallery", () => {
    const cover = "https://admin.connect767.com/uploads/island-guide.jpg";
    const mapped = mapListingDetail({
      id: 12,
      slug: "island-guide",
      title: "Island Guide",
      _embedded: {
        "wp:featuredmedia": [{ source_url: cover }],
      },
      acf: {
        gallery: [
          { url: `${cover}?version=2`, alt: "Repeated cover" },
          { url: "https://admin.connect767.com/uploads/trail.jpg", alt: "Trail" },
        ],
      },
    });

    expect(mapped.gallery).toEqual([
      { alt: "Island Guide cover photo", src: cover },
      { alt: "Trail", src: "https://admin.connect767.com/uploads/trail.jpg" },
    ]);
  });

  it("only builds a contact object when at least one contact field is present", () => {
    const withoutContact = mapListingDetail({ id: 1, slug: "a", title: "A", acf: {} });
    expect(withoutContact.contact).toBeNull();

    const withContact = mapListingDetail({ id: 2, slug: "b", title: "B", acf: { phone: "555-1234" } });
    expect(withContact.contact).not.toBeNull();
    expect(withContact.contact.phone).toBe("555-1234");
  });

  it("recovers saved location and credentials when ACF omits registered meta", () => {
    const mapped = mapListingDetail({
      id: 9,
      slug: "legacy-professional",
      title: "Legacy Professional",
      acf: { phone: "555-1234" },
      meta: {
        location_display: "Roseau, Dominica",
        education: "Master's Degree",
        degree_type: "Business Administration",
      },
    });

    expect(mapped.location).toBe("Roseau, Dominica");
    expect(mapped.contact.address).toBe("Roseau, Dominica");
    expect(mapped.education).toBe("Master's Degree");
    expect(mapped.degreeType).toBe("Business Administration");
  });

  it("supports credential aliases used by older listing records", () => {
    const mapped = mapListingDetail({
      id: 10,
      slug: "legacy-credential-keys",
      title: "Legacy Credential Keys",
      meta: {
        degree_level: "Bachelor's Degree",
        field_of_study: "Accounting",
      },
    });

    expect(mapped.education).toBe("Bachelor's Degree");
    expect(mapped.degreeType).toBe("Accounting");
  });

  it("treats blank credential fields as absent", () => {
    const mapped = mapListingDetail({
      id: 11,
      slug: "blank-credentials",
      title: "Blank Credentials",
      meta: {
        education: "   ",
        degree_type: "\t",
      },
    });

    expect(mapped.education).toBe("");
    expect(mapped.degreeType).toBe("");
  });

  it("keeps listing-owner email private on every public profile", () => {
    const mapped = mapListingDetail({
      id: 4,
      slug: "public-provider",
      title: "Public Provider",
      acf: { email: "owner@example.com", phone: "555-0100" },
    });

    expect(mapped.contact.email).toBe("");
    expect(mapped.contact.phone).toBe("555-0100");
    expect(mapped.searchText).not.toContain("owner@example.com");
  });

  it("hides private contact details for paid-booking profiles", () => {
    const hidden = mapListingDetail({
      id: 3,
      slug: "private-provider",
      title: "Private Provider",
      acf: {
        booking_enabled: true,
        booking_price_cents: 5000,
        hide_contact_info: true,
        phone: "555-0199",
        email: "private@example.com",
        website: "private.example.com",
        address: "12 Private Road",
        instagram: "https://instagram.com/private",
      },
    });

    expect(hidden.contactHidden).toBe(true);
    expect(hidden.contact.email).toBe("");
    expect(hidden.contact.phone).toBe("");
    expect(hidden.contact.website).toBe("");
    expect(hidden.searchText).not.toContain("private@example.com");
    expect(hidden.searchText).not.toContain("555-0199");
    expect(hidden.searchText).not.toContain("private.example.com");
    expect(hidden.searchText).not.toContain("12 private road");
  });

  it("adds https:// to a bare-domain website but leaves a full URL alone", () => {
    const bareDomain = mapListingDetail({ id: 1, slug: "a", title: "A", acf: { website: "example.com" } });
    expect(bareDomain.contact.websiteUrl).toBe("https://example.com");

    const fullUrl = mapListingDetail({ id: 2, slug: "b", title: "B", acf: { website: "https://example.com" } });
    expect(fullUrl.contact.websiteUrl).toBe("https://example.com");
  });
});

describe("mapWpPost", () => {
  it("preserves WordPress editor markup when acf.body is empty", () => {
    // Regression coverage for the `acf.body?.length` fix documented in
    // mappers.js — a naive `acf.body || fallback` never falls back for an
    // empty array since [] is truthy.
    const mapped = mapWpPost(
      { id: 1, slug: "post", title: { rendered: "Title" }, content: { rendered: "<p>Hello</p>" }, acf: { body: [] }, date: "2024-01-01" },
      { detail: true }
    );
    expect(mapped.body).toEqual([{ type: "html", html: "<p>Hello</p>" }]);
  });

  it("uses the real structured body when present", () => {
    const mapped = mapWpPost(
      { id: 1, slug: "post", title: { rendered: "Title" }, acf: { body: [{ type: "h2", text: "Section" }] }, date: "2024-01-01" },
      { detail: true }
    );
    expect(mapped.body).toEqual([{ type: "h2", text: "Section" }]);
  });
});

describe("mapProductTypeCpt", () => {
  it("falls back to a single default 'front' zone when no zones are configured", () => {
    const mapped = mapProductTypeCpt({ id: 1, slug: "tshirt", title: "T-Shirt", acf: {} });
    expect(mapped.placements).toEqual([
      { key: "front", label: "Front", allowText: true, allowLogo: true, allowRecolor: true },
    ]);
  });

  it("maps configured zones, respecting explicit false flags", () => {
    const mapped = mapProductTypeCpt({
      id: 1,
      slug: "tshirt",
      title: "T-Shirt",
      acf: { zones: [{ key: "back", label: "Back", allow_recolor: false }] },
    });
    expect(mapped.placements).toEqual([
      { key: "back", label: "Back", allowText: true, allowLogo: true, allowRecolor: false },
    ]);
  });
});
