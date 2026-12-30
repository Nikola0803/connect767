import { createListingSearchText } from "./listingSearch";
import { currentYearsExperience } from "./experience";
import { findCategory, findIndustry } from "../data/industries";
import { isFreeMeetingPricing, normalizeBookingPriceUnit, normalizeBookingType, normalizeRentalRateUnit } from "./bookingTypes";
import { normalizeBookingRateRules } from "./bookingRates";
import { sortVariationOptions } from "./productVariations";
import { dedupeListingGallery } from "./listingGallery";
import { minimumForReadyMadeCategory } from "./readyMadeMinimums";

/**
 * Mappers between raw WordPress/WooCommerce REST API shapes and the flat
 * "view model" shapes the React components already consume. Keeping this
 * translation in one place means the UI never has to know or care whether
 * its data came from local fixtures or a live WP install — see
 * src/data/repository.js for where these get used.
 */

function stripHtml(html = "") {
  return decodeEntities(html.replace(/<[^>]*>/g, "").trim());
}

/**
 * HTML -> plain text, KEEPING the paragraph structure the author typed.
 *
 * `stripHtml()` is right for titles and excerpts, where markup is noise. It's
 * wrong for a body of writing: WordPress stores a listing description in
 * `post_content` and runs wpautop over it, so
 *
 *     line one
 *
 *     line two
 *
 * comes back as `<p>line one</p>\n<p>line two</p>`. Deleting the tags without
 * putting anything in their place leaves the two paragraphs stuck together on
 * consecutive lines — which is why a blank line typed into the description
 * box never survived to the public profile.
 *
 * Block-level ends become a blank line, <br> a single one, and runs of three
 * or more newlines are squeezed back to one blank line so a gap can't grow
 * every time a description is edited and re-saved.
 */
function htmlToText(html = "") {
  const withBreaks = String(html)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(th|td)>/gi, "\t")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/table>/gi, "\n\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]*>/g, "");

  return decodeEntities(withBreaks)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * WordPress's REST API returns text fields (titles, term names, etc.)
 * with HTML entities encoded — e.g. "Accounting &amp; Bookkeeping" for a
 * term literally named "Accounting & Bookkeeping". That's correct and
 * normal for a classic PHP-templated theme, where the browser's own HTML
 * parser decodes entities as it parses the page. React doesn't do that —
 * `{term.name}` inserts the string as a plain text node, so an encoded
 * "&amp;" shows up on screen exactly as those 5 literal characters, not
 * as "&". Every WP-sourced string needs this before display.
 *
 * Uses a <textarea> rather than a <div> for the decode: setting
 * `.innerHTML` on a textarea never creates real child elements or fires
 * embedded event handlers (the browser treats everything inside as
 * literal text), so this can't become an XSS vector even for a
 * maliciously-crafted string, unlike a div.innerHTML approach would risk.
 */
export function decodeEntities(str = "") {
  if (typeof document === "undefined" || !str) return str;
  const el = document.createElement("textarea");
  el.innerHTML = str;
  return el.value;
}

function firstTerm(wpPost, taxonomy) {
  const terms = wpPost?._embedded?.["wp:term"]?.flat() || [];
  return terms.find((t) => t.taxonomy === taxonomy);
}

/**
 * WordPress boolean meta -> real boolean.
 *
 * These flags are stored as the STRINGS '1' and '0' (see class-meta-fields.php
 * and class-rest-listings.php), and `Boolean("0")` is `true` in JavaScript. A
 * plain Boolean() cast therefore read every switched-OFF flag as ON — so a
 * business that had deliberately turned bookings off would still show the
 * booking form, and every listing would render the verified checkmark.
 */
function isTruthyMeta(value) {
  if (value === true) return true;
  if (value === false || value === null || value === undefined) return false;
  if (typeof value === "number") return value !== 0;
  const v = String(value).trim().toLowerCase();
  return v !== "" && v !== "0" && v !== "false" && v !== "no";
}

function isFeaturedPromotionActive(acf) {
  if (acf.tier === "Featured") return true;
  if (!isTruthyMeta(acf.featured)) return false;
  const endDate = String(acf.featured_until || "").trim();
  return !endDate || endDate >= new Date().toISOString().slice(0, 10);
}

function featuredImage(wpPost) {
  if (wpPost?.featured_image?.url) return wpPost.featured_image.url;
  const media = wpPost?._embedded?.["wp:featuredmedia"]?.[0];
  return media?.source_url || media?.media_details?.sizes?.large?.source_url || "";
}

// A few legacy catalog products were imported with color photos only in the
// parent gallery, not on their individual WooCommerce variations. Their old
// filenames also carry camera timestamps rather than color names, so the CMS
// cannot safely infer the correct pairing from text alone. Keep the verified
// pairings here as a storefront safety net (and mirror them in
// class-woocommerce.php) so every size of a color resolves to the same,
// accurately colored photo.
const productColorImageOverrides = {
  "unisex-stay-connected-t-shirt": {
    black: "whatsappimage20230119at15511am",
    chocolate: "whatsappimage20230119at15656am",
    cream: "milkc767",
    navy: "whatsappimage20230119at15239am",
    oceanblue: "bluec767",
    white: "whitec767",
  },
  "unisex-sissarou-t-shirt": {
    black: "whatsappimage20230119at21109am",
    chocolate: "whatsappimage20230119at20655am1",
    cream: "milkparrot",
    green: "greenparrot",
    navy: "whatsappimage20230119at20859am",
    white: "whiteparrot",
  },
  "cotton-crew-neck-t-shirts": {
    blue: "174a0524editscaled1scaled",
    red: "174a9975editscaled1scaled",
  },
};

function normalizedImageKey(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function correctedVariationImage(wc, variation) {
  const overrides = productColorImageOverrides[wc.slug];
  if (!overrides) return variation.image || null;

  const color = Object.entries(variation.attributes || {}).find(([name]) =>
    /colou?r/i.test(name)
  )?.[1];
  const imageNeedle = overrides[normalizedImageKey(color)];
  if (!imageNeedle) return variation.image || null;

  return (
    (wc.images || []).find((image) => normalizedImageKey(image.src).includes(imageNeedle))?.src ||
    variation.image ||
    null
  );
}

function splitProductSizeGuide(description) {
  const marker = /\bsize\s+(?:chart|guide)\b/i.exec(description);
  if (!marker) return { description, sizeGuideText: "" };

  const candidate = description.slice(marker.index).trim();
  const hasMeasurements = /\b(length|width|chest|waist|hip|height|inches|centimeters|cm)\b/i.test(candidate);
  const numericValues = (candidate.match(/\d+(?:[¼½¾⅛⅜⅝⅞])?/g) || []).length;
  const hasStructuredValues = numericValues >= 2 && (/\t/.test(candidate) || /\b(XS|S|M|L|XL|\dXL)\b/i.test(candidate));
  if (!hasMeasurements || !hasStructuredValues) {
    return { description, sizeGuideText: "" };
  }

  return {
    description: description.slice(0, marker.index).trim(),
    sizeGuideText: candidate,
  };
}

function uniformCatalogDetails(wc, description) {
  if (!wc.ready_made) return {};
  // Older catalog responses carry verified facts in the existing copy rather
  // than in structured fields. Match only explicit statements of inclusion
  // and timing, never customization options such as a list of sock colors.
  const contents = description.match(/\bthe listed price is for one complete uniform set, which includes ([^.!?\n]+)\./i)?.[1];
  const timing = description.match(/\b(please allow approximately \d+(?:\s*[–—-]\s*\d+)?\s+(?:business\s+)?(?:days?|weeks?)\s+from order confirmation to delivery\.)/i)?.[1];
  const socks = description.match(/\bsocks are (not )?included\s*(?:[.!?]|$)/i);
  return {
    uniformKitContents: htmlToText(wc.uniform_kit_contents || "") || (contents ? `Includes ${contents}.` : ""),
    uniformSocksIncluded: typeof wc.uniform_socks_included === "boolean" ? wc.uniform_socks_included : socks ? !socks[1] : null,
    productionTimeline: htmlToText(wc.production_timeline || "") || timing || "",
  };
}

/** WooCommerce `product` -> shop ProductCard view model */
export function mapWcProduct(wc) {
  const gallery = (wc.images || [])
    .map((image) => ({
      src: image?.src || "",
      srcSet: image?.srcset || "",
      sizes: image?.sizes || "",
      alt: decodeEntities(image?.alt || wc.name || "Product image"),
      name: decodeEntities(image?.name || ""),
      width: Number(image?.width) || 0,
      height: Number(image?.height) || 0,
      isSizeChart: Boolean(image?.is_size_chart),
    }))
    .filter((image, index, images) =>
      image.src && images.findIndex((candidate) => candidate.src === image.src) === index
    );
  const allCategories = (wc.categories || [])
    .map((category) => ({
      name: decodeEntities(category?.name || ""),
      slug: category?.slug || "",
    }))
    .filter((category) => category.name || category.slug);
  const assignedCategories = allCategories.filter((category) => category.slug !== "uncategorized");
  const categories = assignedCategories.length ? assignedCategories : allCategories;
  const primaryCategory = categories[0] || {};
  const rawDescription = htmlToText(wc.description || wc.short_description || "");
  const descriptionParts = splitProductSizeGuide(rawDescription);
  const mappedSizeChart = wc.size_chart
    ? {
        src: wc.size_chart.src || "",
        alt: decodeEntities(wc.size_chart.alt || `${wc.name || "Product"} size guide`),
        name: decodeEntities(wc.size_chart.name || "Size guide"),
        width: Number(wc.size_chart.width) || 0,
        height: Number(wc.size_chart.height) || 0,
        isSizeChart: true,
      }
    : gallery.find((image) => image.isSizeChart) || null;

  return {
    id: wc.id,
    slug: wc.slug,
    title: decodeEntities(wc.name),
    description: descriptionParts.description,
    sizeGuideText: descriptionParts.sizeGuideText,
    sizeChart: mappedSizeChart,
    // WooCommerce products can belong to several categories. Retain the
    // complete assignment for filtering/search while keeping the first real
    // category as the concise label shown on product cards.
    categories,
    category: primaryCategory.name || "",
    categorySlug: primaryCategory.slug || "",
    readyMade: Boolean(wc.ready_made),
    uniformCategory: wc.uniform_category || "",
    minimumOrderQuantity: Math.max(1, Number(wc.minimum_order_quantity) || (wc.ready_made ? minimumForReadyMadeCategory(wc.uniform_category) : 1)),
    ...uniformCatalogDetails(wc, descriptionParts.description),
    storeAvailability: wc.store_availability || "both",
    price: parseFloat(wc.price || wc.regular_price || 0),
    originalPrice: wc.on_sale && wc.regular_price ? parseFloat(wc.regular_price) : null,
    featured: Boolean(wc.featured),
    menuOrder: Number(wc.menu_order) || 0,
    dateCreated: wc.date_created || "",
    rating: wc.average_rating || "0",
    reviews: `(${wc.rating_count ?? 0})`,
    reviewData: wc.review_data,
    tags: (wc.tags || []).map((t) => decodeEntities(t.name)),
    image: gallery[0]?.src || "",
    gallery,
    stockStatus: wc.stock_status || "",
    inStock: wc.stock_status !== "outofstock",
    stockQuantity:
      wc.stock_quantity === null || wc.stock_quantity === undefined
        ? null
        : Math.max(0, Number(wc.stock_quantity) || 0),
    backordersAllowed: Boolean(wc.backorders_allowed),
    needsShipping: wc.needs_shipping !== false,
    // Variable products (the normal WooCommerce setup for apparel — Size,
    // Color, etc.) — `attributes` drives the picker UI, `variations` is
    // matched against the current picks to find price/stock/image/id for
    // the exact SKU actually being ordered. Simple products just won't
    // have either of these, and the detail page treats that as "no picker
    // needed."
    type: wc.type || "simple",
    purchasable: wc.purchasable !== false,
    attributes: (wc.attributes || []).filter((attribute) => attribute.variation !== false).map((attribute) => ({
      ...attribute,
      options: sortVariationOptions(attribute.name, attribute.options || []),
    })),
    variations: (wc.variations || []).map((v) => ({
      id: v.id,
      // Raw WC variation attribute keys look like `attribute_pa_size` (or
      // `attribute_size` for a custom, non-global attribute) with
      // slugified lowercase values (e.g. "small") — normalized here to
      // bare lowercase attribute names so matching against the picker's
      // selected labels is a simple case-insensitive compare, regardless
      // of whether an attribute happens to be global or custom.
      attributes: Object.fromEntries(
        Object.entries(v.attributes || {}).map(([key, value]) => [
          key.replace(/^attribute_/, "").replace(/^pa_/, "").toLowerCase(),
          String(value).toLowerCase(),
        ])
      ),
      price: parseFloat(v.price || v.regular_price || 0),
      regularPrice: v.regular_price ? parseFloat(v.regular_price) : null,
      onSale: Boolean(v.on_sale),
      stockStatus: v.stock_status || "",
      inStock: v.stock_status !== "outofstock",
      stockQuantity:
        v.stock_quantity === null || v.stock_quantity === undefined
          ? null
          : Math.max(0, Number(v.stock_quantity) || 0),
      backordersAllowed: Boolean(v.backorders_allowed),
      needsShipping: v.needs_shipping !== false,
      purchasable: v.purchasable !== false,
      image: correctedVariationImage(wc, v),
    })),
  };
}

/** WooCommerce product category -> shop filter pill */
export function mapWcCategory(wc) {
  return {
    slug: wc.slug,
    label: decodeEntities(wc.name),
    icon: wc.acf?.icon || "ri-price-tag-3-line", // set via ACF on the term, falls back to a default
  };
}

/** WordPress `listing` CPT -> directory card view model */
export function mapListingCpt(wp) {
  // WordPress can expose Connect767 fields through either registered `meta`
  // or the synthetic/real ACF object. Merge both instead of choosing one:
  // a real ACF installation may omit newly-added fields while registered
  // post meta already contains them. ACF remains authoritative when both
  // provide the same key.
  const acf = { ...(wp.meta || {}), ...(wp.acf || {}) };
  if (Object.prototype.hasOwnProperty.call(wp, "booking_rate_unit")) {
    acf.booking_rate_unit = wp.booking_rate_unit;
  }
  if (Object.prototype.hasOwnProperty.call(wp, "booking_rate_rules")) {
    acf.booking_rate_rules = wp.booking_rate_rules;
  }
  const bookingType = normalizeBookingType(acf.booking_type);
  const bookingPriceUnit = normalizeBookingPriceUnit(wp.booking_price_unit ?? acf.booking_price_unit, bookingType);
  const freeMeeting = isFreeMeetingPricing(bookingType, bookingPriceUnit);
  const legacyFeaturedTier = acf.tier === "Featured";
  const listingTier = legacyFeaturedTier ? "Free" : acf.tier || "Free";
  const isFeatured = isFeaturedPromotionActive(acf);
  // A listing carries up to two listing_category terms: the top-level
  // category (parent === 0, e.g. "services") and the industry under it
  // (parent !== 0, e.g. "accounting-and-bookkeeping"). firstTerm() grabbed
  // whichever came first in the embed, so categorySlug could end up being
  // the industry slug — and DirectoryPage's top-level filter
  // (`l.categorySlug === category`) would then never match the listing.
  // Split them explicitly instead.
  const hierarchyTerms = Array.isArray(wp?.listing_category_hierarchy)
    ? wp.listing_category_hierarchy
    : [];
  const embeddedTerms = wp?._embedded?.["wp:term"]?.flat() || [];
  const allCatTerms = (hierarchyTerms.length ? hierarchyTerms : embeddedTerms).filter(
    (t) => t.taxonomy === "listing_category"
  );
  // Core's embedded terms can omit `parent`, so do not rely on that field
  // alone. A canonical industry slug is enough to recover both sides of the
  // hierarchy, including records saved by older plugin versions that only
  // persisted `category_slug`.
  const industryTerm =
    allCatTerms.find((t) => t.parent && findIndustry(t.slug)) ||
    allCatTerms.find((t) => findIndustry(t.slug)) ||
    allCatTerms.find((t) => t.parent) ||
    allCatTerms.find((t) => !findCategory(t.slug)) ||
    null;
  const persistedIndustrySlug =
    acf.category_slug || wp.industrySlug || wp.industry_slug || wp.category_slug || "";
  const industry = findIndustry(industryTerm?.slug) || findIndustry(persistedIndustrySlug);
  const parentCategorySlug =
    industry?.categorySlug ||
    findCategory(allCatTerms.find((t) => !t.parent)?.slug)?.slug ||
    findCategory(persistedIndustrySlug)?.slug ||
    "";
  const parentCategory = findCategory(parentCategorySlug);
  const categoryTerm =
    allCatTerms.find((t) => t.slug === parentCategorySlug) ||
    allCatTerms.find((t) => !t.parent && findCategory(t.slug)) ||
    null;

  const title = stripHtml(wp.title?.rendered || wp.title || "");
  const category = decodeEntities(
    categoryTerm?.name || parentCategory?.label || acf.category_label || ""
  );
  const categorySlug = parentCategorySlug || categoryTerm?.slug || "";
  const industrySlug = industry?.slug || industryTerm?.slug || "";
  const industryLabel = decodeEntities(industry?.label || industryTerm?.name || "");
  const yearsExperience = currentYearsExperience(
    acf.years_experience,
    acf.years_experience_as_of_year,
  );
  const contactHidden = isTruthyMeta(acf.hide_contact_info);
  const reviewCount = Math.max(0, Number(acf.review_count) || 0);
  // Older listings and custom REST responses do not all expose these fields
  // under the same key. Normalize the known persisted aliases here so a
  // filled location or credential never disappears merely because the
  // profile predates the current form field names.
  const listingLocation =
    acf.location || acf.location_display || wp.location || wp.locationDisplay || "";
  const education = String(
    acf.education ||
    acf.degree_level ||
    acf.highest_degree_level ||
    wp.education ||
    wp.degreeLevel ||
    ""
  ).trim();
  const degreeType = String(
    acf.degree_type ||
    acf.degreeType ||
    acf.field_of_study ||
    wp.degreeType ||
    wp.fieldOfStudy ||
    ""
  ).trim();
  const coverPhoto = featuredImage(wp);
  const publicProfile = {
    title,
    slug: wp.slug,
    description: acf.description || htmlToText(wp.content?.rendered || ""),
    storefrontProductSearch: acf.storefront_product_search || "",
    category,
    categorySlug,
    parentCategorySlug,
    parentCategoryLabel: category,
    industry: industrySlug ? { name: industryLabel, slug: industrySlug } : null,
    priceTier: acf.price_tier || "$",
    tier: listingTier,
    verified: isTruthyMeta(acf.verified) ? "verified" : "",
    rating: acf.rating || "0",
    reviewCount,
    location: {
      display: listingLocation,
      country: acf.location_country || "",
      region: acf.location_region || "",
      city: acf.location_city || "",
      address: contactHidden ? "" : acf.address || "",
    },
    education,
    degreeType,
    experienceLevel: acf.experience_level || "",
    yearsExperience,
    tags: acf.tags || [],
    amenities: acf.amenities || [],
    hours: acf.hours || [],
    gallery: acf.gallery || [],
    reviews: acf.reviews || [],
    contact: {
      phone: contactHidden ? "" : acf.phone || "",
      email: "",
      website: contactHidden ? "" : acf.website || "",
      instagram: contactHidden ? "" : acf.instagram || "",
      facebook: contactHidden ? "" : acf.facebook || "",
      youtube: contactHidden ? "" : acf.youtube || "",
      twitter: contactHidden ? "" : acf.twitter || "",
      whatsapp: contactHidden ? "" : acf.whatsapp || "",
    },
    attributes: [
      isTruthyMeta(acf.verified) ? "verified" : "",
      isFeatured ? "featured" : "",
      isTruthyMeta(acf.booking_enabled) ? "booking available accepts bookings" : "",
    ],
    map: acf.map_embed_url || "",
    media: {
      logo: acf.logo || "",
      fallbackImage: acf.fallback_image || "",
      featuredImage: coverPhoto,
    },
  };

  return {
    id: wp.id,
    slug: wp.slug,
    title,
    category,
    categorySlug,
    parentCategorySlug,
    parentCategoryLabel: category,
    // Powers DirectoryPage's industry sub-filter (`l.industrySlug ===
    // industry`) — this was never populated before, so the sub-filter
    // silently matched nothing on live data.
    industrySlug,
    industryLabel,
    description: acf.description || htmlToText(wp.content?.rendered || ""),
    logo: acf.logo || "",
    tags: (acf.tags || []).map((tag) => decodeEntities(tag)),
    amenities: (acf.amenities || []).map((amenity) => decodeEntities(amenity)),
    price: acf.price_tier || "$",
    location: listingLocation,
    badge: listingTier,
    badgeIcon:
      listingTier === "Classified"
        ? "ri-vip-crown-line"
        : "ri-price-tag-3-line",
    isFeatured,
    featuredUntil: acf.featured_until || "",
    verified: isTruthyMeta(acf.verified),
    // The CMS downgrades expired plans in public responses. Keep identity verification independent.
    paidClassified: listingTier === "Classified" && acf.payment_status === "paid",
    // Backed by the CMS's `booking_enabled` meta (class-meta-fields.php) and
    // class-rest-bookings.php, both of which already existed — the frontend
    // simply never read or wrote it, so the owner had no way to turn bookings
    // on despite it being advertised as a Classified feature.
    bookingEnabled: isTruthyMeta(acf.booking_enabled),
    sellProducts: isTruthyMeta(acf.sell_products),
    hasStorefrontProducts: Number(acf.storefront_product_count || 0) > 0,
    storefrontProductCount: Math.max(0, Number(acf.storefront_product_count) || 0),
    storefrontFulfillmentOptions: Array.isArray(acf.storefront_fulfillment_options)
      ? acf.storefront_fulfillment_options
      : [],
    storefrontProductSearch: acf.storefront_product_search || "",
    contactHidden,
    bookingType,
    bookingPriceCents: freeMeeting ? 0 : Math.max(0, Number(acf.booking_price_cents) || 0),
    bookingRentalRateUnit: normalizeRentalRateUnit(acf.booking_rate_unit, acf.booking_type),
    bookingRateRules: freeMeeting ? [] : normalizeBookingRateRules(acf.booking_rate_rules),
    bookingDurationMinutes: Math.max(15, Number(acf.booking_duration_minutes) || 30),
    bookingPriceUnit,
    bookingMaxDurationMinutes: Math.max(15, Number(acf.booking_max_duration_minutes) || 120),
    bookingTimezone: wp.booking_timezone || "",
    rating: acf.rating || "0",
    reviewCount,
    dateCreated: wp.date_gmt || wp.date || "",
    reviews: `(${reviewCount})`,
    // The cover photo IS the WordPress featured image — class-rest-listings.php
    // stores the uploaded `coverPhoto` with set_post_thumbnail(), not as a
    // meta field (which is also why it has no URL row in wp-admin next to
    // logo/gallery; it's in the Featured image box). It therefore has to win
    // over the gallery here: the old order put gallery first, so the moment a
    // listing had any gallery image the owner's chosen cover was silently
    // discarded everywhere — cards, profile hero, and the edit form's prefill.
    coverPhoto,
    image: coverPhoto || acf.gallery?.[0]?.url || acf.fallback_image || "",
    coverPhotoSrcSet: wp.featured_image?.srcset || "",
    coverPhotoSizes: wp.featured_image?.sizes || "",
    coverPhotoWidth: Number(wp.featured_image?.width) || 0,
    coverPhotoHeight: Number(wp.featured_image?.height) || 0,
    // Owner-set credentials — shown as small badges on both the directory
    // card (DirectoryListingCard.jsx) and the full profile
    // (ListingProfile.jsx). Optional: an empty string just means the
    // badge doesn't render.
    // `education` (degree level) and `experience_level` are the original
    // free-text pair. `degree_type` and `years_experience` were added
    // alongside them rather than replacing them, so listings created before
    // the split keep rendering exactly as they did — ListingProfile falls
    // back to experienceLevel whenever yearsExperience is absent.
    education,
    degreeType,
    experienceLevel: acf.experience_level || "",
    yearsExperience,
    // Crop anchor + zoom the owner picked in AddListingPage.jsx's
    // PositionPicker — see src/lib/imagePosition.js's imageCropStyle(),
    // applied wherever these images render (cards, full profile).
    logoPosition: acf.logo_position || "center",
    logoZoom: Number(acf.logo_zoom) || 1,
    // A top-biased fallback keeps faces visible on portrait photography.
    // Any crop selected by the listing owner still takes precedence.
    coverPosition: acf.cover_position || "top",
    coverZoom: Number(acf.cover_zoom) || 1,
    // The first CMS implementation forced every saved value to `cover`, so
    // that legacy value cannot reliably mean an owner explicitly chose a
    // crop. Treat it as Smart. New explicit crops are stored as
    // `manual-cover`. Never carry a removed cover's crop onto a gallery fallback.
    coverFit:
      acf.cover_fit === "manual-cover"
        ? (coverPhoto ? "cover" : "contain")
        : acf.cover_fit === "contain"
          ? "contain"
          : "smart",
    // Precomputed from every public, user-visible profile value so the
    // directory can search details that are not rendered on its cards.
    searchText: createListingSearchText(publicProfile),
  };
}

/** WordPress `listing` CPT -> full listing detail view model */
export function mapListingDetail(wp) {
  const base = mapListingCpt(wp);
  // Match mapListingCpt's merge behavior. Some WordPress/ACF responses
  // include an `acf` object but leave newer fields only in registered meta;
  // choosing one object made those saved values vanish on the full profile.
  const acf = { ...(wp.meta || {}), ...(wp.acf || {}) };
  const contactLocation =
    acf.address || acf.location || acf.location_display || base.location || "";
  const hasContactInfo = Boolean(
    acf.phone ||
      acf.email ||
      acf.website ||
      contactLocation ||
      acf.instagram ||
      acf.facebook ||
      acf.youtube ||
      acf.twitter ||
      acf.whatsapp
  );

  return {
    ...base,
    logo: acf.logo || "",
    categoryPath: base.parentCategorySlug || base.categorySlug,
    categoryLabel: base.parentCategoryLabel || base.category,
    description: acf.description || htmlToText(wp.content?.rendered || ""),
    tags: (acf.tags || []).map((t) => decodeEntities(t)),
    amenities: acf.amenities || [],
    hours: acf.hours || [],
    // Cover photo leads the gallery so it's the hero image on the profile,
    // with the owner's uploaded gallery behind it. Without this the profile
    // showed gallery[0] as the main image and the cover never appeared at all.
    gallery: dedupeListingGallery([
      ...(base.coverPhoto ? [{ alt: `${base.title} cover photo`, src: base.coverPhoto }] : []),
      ...(acf.gallery || []).map((img) => ({ alt: img.alt || base.title, src: img.url })),
    ]),
    reviews: (acf.reviews || []).map((r) => ({
      initial: r.name?.[0]?.toUpperCase() || "?",
      name: decodeEntities(r.name),
      time: r.time,
      stars: Number(r.stars) || 5,
      text: decodeEntities(r.text),
    })),
    contact: base.contactHidden
      ? {
          phone: "",
          email: "",
          website: "",
          websiteUrl: "",
          address: "",
          instagram: "",
          facebook: "",
          youtube: "",
          twitter: "",
          whatsapp: "",
        }
      : hasContactInfo
      ? {
          phone: acf.phone || "",
          email: "",
          website: acf.website || "",
          websiteUrl: acf.website
            ? acf.website.startsWith("http")
              ? acf.website
              : `https://${acf.website}`
            : "",
          address: contactLocation,
          instagram: acf.instagram || "",
          facebook: acf.facebook || "",
          youtube: acf.youtube || "",
          twitter: acf.twitter || "",
          // Not a URL — ListingProfile.jsx builds the wa.me chat link
          // itself from a plain phone number, same as `phone`'s tel: link.
          whatsapp: acf.whatsapp || "",
        }
      : null,
    mapEmbedUrl: acf.map_embed_url || null,
  };
}

/** WordPress core `post` -> homepage/blog card view model */
export function mapWpPost(wp, { detail = false } = {}) {
  const category = firstTerm(wp, "category");
  const acf = wp.acf || wp.meta || {};

  const base = {
    id: wp.id,
    slug: wp.slug,
    tag: decodeEntities(category?.name || "Journal"),
    categorySlug: category?.slug || "",
    date: new Date(wp.date).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }),
    readTime: acf.reading_time ? `${acf.reading_time} min read` : "5 min read",
    title: stripHtml(wp.title?.rendered || ""),
    excerpt: stripHtml(wp.excerpt?.rendered || ""),
    image: featuredImage(wp) || acf.fallback_image || "",
    // Optional explicit relationship to a directory profile. Editors set the
    // listing slug in WordPress; the profile then exposes a direct article
    // link without relying on matching display titles.
    relatedListingSlug: String(acf.related_listing_slug || "").trim(),
  };

  if (!detail) return base;

  return {
    ...base,
    author: acf.author_key || "team",
    // Real WordPress author data (name/avatar/bio), present when the post
    // was fetched with _embed=1 — preferred over the local `authors` lookup
    // in blog.js whenever the author isn't one of the three built-in
    // personas (team/amara/marcus). See BlogPostPage.jsx.
    wpAuthor: mapEmbeddedAuthor(wp),
    tags: (acf.tags || []).map((t) => decodeEntities(t)),
    // Checks length explicitly rather than just `acf.body || fallback` —
    // an empty array is truthy in JS, so a naive `||` fallback would never
    // trigger for a post that simply never had the structured-body field
    // filled in (the normal case for anything written through wp-admin's
    // regular editor). See class-meta-fields.php's build_acf_object() for
    // the matching backend-side fix — this is the defense-in-depth half.
    body: acf.body?.length
      ? acf.body
      : wp.content?.rendered
      ? [{ type: "html", html: wp.content.rendered }]
      : [],
  };
}

/**
 * WordPress `product_type` CPT -> the Product Customizer's config shape
 * (src/data/customizer.js's `productTypes` entries) — this is the
 * admin-managed replacement for what used to be hardcoded in that file.
 * An admin controls every field here from wp-admin (see class-meta-fields.php's
 * product_type_fields()): base price, icon, an optional 3D model URL, the
 * garment color palette, printing techniques, and — most importantly —
 * the `zones` repeater, which is literally "what and where can be
 * customized" for this product (a zone's key/label become a placement tab;
 * allow_text/allow_logo/allow_recolor gate which tools apply there).
 */
export function mapProductTypeCpt(wp) {
  const acf = wp.acf || wp.meta || {};
  const zones = Array.isArray(acf.zones) ? acf.zones : [];

  return {
    id: wp.id,
    slug: wp.slug,
    label: stripHtml(wp.title?.rendered || wp.title || ""),
    icon: acf.icon || "ri-t-shirt-line",
    basePrice: acf.base_price ? Number(acf.base_price) : 0,
    modelUrl: acf.model_url || null,
    colorPalette: acf.color_palette?.length ? acf.color_palette : null,
    techniques: acf.techniques?.length ? acf.techniques : null,
    placements: zones.length
      ? zones.map((z) => ({
          key: z.key,
          label: z.label || z.key,
          allowText: z.allow_text !== false,
          allowLogo: z.allow_logo !== false,
          allowRecolor: z.allow_recolor !== false,
        }))
      : [{ key: "front", label: "Front", allowText: true, allowLogo: true, allowRecolor: true }],
  };
}

function mapEmbeddedAuthor(wp) {
  const author = wp._embedded?.author?.[0];
  if (!author) return null;
  const avatarSizes = author.avatar_urls || {};
  const avatar = avatarSizes["96"] || avatarSizes["48"] || avatarSizes["24"] || "";
  return {
    name: decodeEntities(author.name || ""),
    role: decodeEntities(author.description || ""),
    avatar,
  };
}
