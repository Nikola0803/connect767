import { safeDraftFields, draftGallery, createListingDraftId, isListingDraftId } from "../lib/listingDrafts";
import { isLiveApi } from "../lib/config";
import { wpClient, customClient, wcStoreClient, getStoredUser, getStoredToken } from "../lib/apiClient";
import {
  mapWcProduct,
  mapWcCategory,
  mapListingCpt,
  mapListingDetail,
  mapWpPost,
  mapProductTypeCpt,
  decodeEntities,
} from "../lib/mappers";
import { hydrateMatchedListings, matchListingsLocally } from "../lib/matching";
import { isFreeMeetingPricing, normalizeBookingPriceUnit, normalizeBookingType, normalizeRentalRateUnit } from "../lib/bookingTypes";
import { hasPaidBookingRate } from "../lib/payoutSettings";
import { normalizeBookingRateRules } from "../lib/bookingRates";
import { applyAuthResponse, refreshCurrentUser, register } from "../lib/authClient";
import { allIndustries } from "./industries";
import { createListingSearchText } from "../lib/listingSearch";
import { uniformShippingRate } from "../lib/uniformShipping";
import { getStoreCountryCode } from "../lib/currency";

// Industry slugs from the canonical taxonomy. The Add Listing wizard submits
// an *industry* slug (e.g. "accounting-and-bookkeeping"); a plugin bug
// (fixed in connect767-cms 1.0.1) used to pass that raw slug to
// wp_set_object_terms(), which creates a brand-new TOP-LEVEL term when the
// industry term doesn't exist yet — which is how "accounting-and-bookkeeping"
// showed up as a major category on the directory page and in the homepage
// pills. The plugin now reparents those strays on upgrade, but this filter
// keeps them out of the top-level category UI regardless of backend state.
const industrySlugSet = new Set(allIndustries.map((i) => i.slug));

// Storefront-only archive rules. The WooCommerce records remain intact in
// WordPress so they can be restored later, but hidden categories and every
// product assigned to them are excluded from all public shop surfaces.
const hiddenShopCategorySlugs = new Set(["shy-guy-dominica-tours"]);

function isHiddenShopCategory(category) {
  const slug = String(category?.slug || category?.categorySlug || "").toLowerCase();
  const name = String(category?.name || category?.label || category?.category || "").toLowerCase();
  return hiddenShopCategorySlugs.has(slug) || name === "shy guy dominica tours";
}

function isHiddenShopProduct(product) {
  return isHiddenShopCategory(product) || (product?.categories || []).some(isHiddenShopCategory);
}

// Local fixtures — used until the WordPress/WooCommerce plugin is live.
import { products as localProducts, shopCategories as localShopCategories } from "./shop";
import {
  directoryListings as localListings,
  directoryCategories as localDirectoryCategories,
  canonicalDirectoryCategories,
  canonicalHomeCategories,
} from "./directory";
import { listingDetails as localListingDetails } from "./listingDetails";
import { productTypes as localProductTypes } from "./customizer";
import { categories as localHomeCategories } from "./content";
import { blogPosts as localBlogPosts, blogCategories as localBlogCategories, getRelatedPosts } from "./blog";
import { localCommunityPosts } from "./community";

// ---------- Business community feed ----------

export async function getCommunityPosts(params = {}) {
  if (!isLiveApi) {
    const posts = params.type ? localCommunityPosts.filter((post) => post.type === params.type) : localCommunityPosts;
    return { posts, page: 1, totalPages: 1, tab: params.tab || "for-you", type: params.type || "" };
  }
  return customClient.get("/community/posts", params);
}

export async function createCommunityPost(payload) {
  if (!isLiveApi) {
    return {
      id: `local-${Date.now()}`,
      ...payload,
      mediaUrl: payload.image ? URL.createObjectURL(payload.image) : payload.mediaUrl || "",
      videoUrl: payload.video ? URL.createObjectURL(payload.video) : payload.videoUrl || "",
      fileUrl: payload.file ? URL.createObjectURL(payload.file) : payload.fileUrl || "",
      fileName: payload.file?.name || payload.fileName || "",
      fileType: payload.file?.type || payload.fileType || "",
      fileSize: payload.file?.size || payload.fileSize || 0,
      linkUrl: payload.linkUrl || "",
      listingSlug: payload.listingSlug || "",
      listingTitle: payload.listingTitle || "Your business",
      listingLogo: payload.listingLogo || "",
      createdAt: new Date().toISOString(),
      reactions: {},
      viewerReaction: "",
      totalReactions: 0,
      comments: [],
    };
  }

  if (payload.image || payload.video || payload.file) {
    const form = new FormData();
    form.append("listingId", String(payload.listingId));
    form.append("text", payload.text);
    form.append("type", payload.type || "status");
    form.append("fontStyle", payload.fontStyle || "default");
    if (payload.emotion) form.append("emotion", payload.emotion);
    if (payload.activity) form.append("activity", payload.activity);
    if (payload.postLocation) form.append("postLocation", payload.postLocation);
    if (Number.isFinite(payload.latitude)) form.append("latitude", String(payload.latitude));
    if (Number.isFinite(payload.longitude)) form.append("longitude", String(payload.longitude));
    if (payload.mentions?.length) form.append("mentions", JSON.stringify(payload.mentions));
    if (payload.details && Object.keys(payload.details).length) form.append("details", JSON.stringify(payload.details));
    if (payload.image) form.append("image", payload.image);
    if (payload.video) form.append("video", payload.video);
    if (payload.file) form.append("file", payload.file);
    const created = await customClient.post("/community/posts", form);
    return {
      ...created,
      listingLogo: created?.listingLogo || payload.listingLogo || "",
      activity: created?.activity || payload.activity || "",
      postLocation: created?.postLocation || payload.postLocation || "",
      latitude: created?.latitude ?? payload.latitude ?? null,
      longitude: created?.longitude ?? payload.longitude ?? null,
      mentions: created?.mentions?.length ? created.mentions : payload.mentions || [],
      details: created?.details || payload.details || {},
      fontStyle: created?.fontStyle || payload.fontStyle || "default",
      fileUrl: created?.fileUrl || "",
      fileName: created?.fileName || payload.file?.name || "",
      fileType: created?.fileType || payload.file?.type || "",
      fileSize: created?.fileSize || payload.file?.size || 0,
    };
  }

  const created = await customClient.post("/community/posts", payload);
  return {
    ...created,
    listingLogo: created?.listingLogo || payload.listingLogo || "",
    activity: created?.activity || payload.activity || "",
    postLocation: created?.postLocation || payload.postLocation || "",
    latitude: created?.latitude ?? payload.latitude ?? null,
    longitude: created?.longitude ?? payload.longitude ?? null,
    mentions: created?.mentions?.length ? created.mentions : payload.mentions || [],
    details: created?.details || payload.details || {},
    fontStyle: created?.fontStyle || payload.fontStyle || "default",
  };
}

export async function toggleCommunityReaction(postId, reactionType = "like") {
  if (!isLiveApi) return null;
  return customClient.post(`/community/posts/${postId}/reactions`, { type: reactionType });
}

export async function createCommunityComment(postId, text, parentId = 0, options = {}) {
  const attachment = options.attachment || null;
  const attachmentType = options.attachmentType || "";
  if (!isLiveApi) {
    const previewUrl = attachment && typeof URL !== "undefined" && URL.createObjectURL
      ? URL.createObjectURL(attachment)
      : "";
    return {
      id: `local-comment-${Date.now()}`,
      parentId,
      name: "You",
      text,
      createdAt: new Date().toISOString(),
      reactions: {},
      mediaUrl: ["image", "gif"].includes(attachmentType) ? previewUrl : "",
      videoUrl: attachmentType === "video" ? previewUrl : "",
      fileUrl: attachmentType === "file" ? previewUrl : "",
      fileName: attachmentType === "file" ? attachment?.name || "" : "",
      fileSize: attachmentType === "file" ? attachment?.size || 0 : 0,
    };
  }
  const payload = new FormData();
  payload.append("text", text);
  payload.append("parentId", String(parentId || 0));
  if (attachment) {
    payload.append(["image", "gif"].includes(attachmentType) ? "image" : attachmentType, attachment);
  }
  return customClient.post(`/community/posts/${postId}/comments`, payload);
}

export async function updateCommunityComment(commentId, text) {
  if (!isLiveApi) return { id: commentId, text };
  return customClient.post(`/community/comments/${commentId}`, { text });
}

export async function deleteCommunityComment(commentId) {
  if (!isLiveApi) return { deleted: true, id: commentId };
  return customClient.del(`/community/comments/${commentId}`);
}

export async function toggleCommunityCommentReaction(commentId, type = "like") {
  if (!isLiveApi) return { reactions: { [type]: 1 }, viewerReaction: type, total: 1 };
  return customClient.post(`/community/comments/${commentId}/reactions`, { type });
}

export async function toggleCommunityBookmark(postId) {
  if (!isLiveApi) return { bookmarked: true };
  return customClient.post(`/community/posts/${postId}/bookmark`, {});
}

export async function toggleCommunityRepost(postId, payload = {}) {
  if (!isLiveApi) return { reposted: true, count: 1 };
  return customClient.post(`/community/posts/${postId}/repost`, payload);
}

export async function toggleCommunityFollow(listingId) {
  if (!isLiveApi) return { following: true, listingId };
  return customClient.post(`/community/listings/${listingId}/follow`, {});
}

export async function getCommunityNotifications(limit = 20) {
  if (!isLiveApi) return { notifications: [], unread: 0 };
  return customClient.get("/community/notifications", { limit });
}

export async function markCommunityNotificationsRead(ids = []) {
  if (!isLiveApi) return { read: true };
  return customClient.post("/community/notifications/read", { ids });
}

// Private account state keeps guest-friendly local cart/saves available on
// every device after sign-in. The endpoint updates only fields supplied by a
// caller so independent providers cannot overwrite one another.
export async function getAccountState() {
  if (!isLiveApi) return { savedListings: [], cartItems: [], updatedAt: "" };
  return customClient.get("/account/state");
}

export async function updateAccountState(payload) {
  if (!isLiveApi) return payload;
  return customClient.post("/account/state", payload);
}

export async function deleteCommunityPost(postId) {
  if (!isLiveApi) return { deleted: true, id: postId };
  return customClient.del(`/community/posts/${postId}`);
}

export async function updateCommunityPost(postId, text) {
  if (!isLiveApi) return { id: postId, text };
  return customClient.post(`/community/posts/${postId}`, { text });
}

export async function reportCommunityPost(postId, reason) {
  if (!isLiveApi) return { reported: true, id: postId, reason };
  return customClient.post(`/community/posts/${postId}/reports`, { reason });
}

/**
 * Every function here returns a Promise and the same shape, whether the data
 * comes from local fixtures (today) or a live WordPress/WooCommerce REST API
 * (once VITE_WP_BASE_URL is set — see src/lib/config.js). Pages should always
 * go through this file rather than importing the fixture files directly, so
 * swapping the backend later is a one-file change.
 */

// ---------- Shop (WooCommerce `product`) ----------

export async function getProducts() {
  if (isLiveApi) {
    const wc = await customClient.get("/shop/products", {
      store: getStoreCountryCode(),
      view: "catalog",
    });
    let featuredIds = null;

    // CMS releases before this fix did not expose WooCommerce's Featured
    // flag. Read the public Store API as a compatibility bridge so Featured
    // works immediately during the plugin rollout; once every custom response
    // includes `featured`, this extra request disappears automatically.
    if (wc.some((product) => typeof product.featured !== "boolean")) {
      try {
        const featuredProducts = await wcStoreClient.get("/products", {
          featured: true,
          per_page: 100,
        });
        featuredIds = new Set(featuredProducts.map((product) => Number(product.id)));
      } catch {
        // Products still render if the optional compatibility request fails.
        // They simply retain the server's existing order until the CMS update.
      }
    }

    return wc
      .filter((product) => !isHiddenShopProduct(product))
      .map((product) =>
        mapWcProduct({
          ...product,
          featured: featuredIds ? featuredIds.has(Number(product.id)) : product.featured,
        })
      );
  }
  return localProducts.filter((product) => !isHiddenShopProduct(product));
}

export async function getProductBySlug(slug) {
  if (isLiveApi) {
    // Detail responses include the latest public reviews and moderation state.
    const wc = await customClient.get("/shop/products", { slug, store: getStoreCountryCode() }, { cache: "no-store" });
    if (!wc[0] || isHiddenShopProduct(wc[0])) return null;

    const product = mapWcProduct(wc[0]);
    if (product.description) return product;

    // CMS versions before 1.4.3 omitted both WooCommerce description fields.
    // The public Store API already exposes them, so keep existing storefronts
    // correct during the plugin rollout rather than showing hard-coded copy.
    try {
      const storeProducts = await wcStoreClient.get("/products", { slug });
      const storeProduct = storeProducts?.[0];
      if (storeProduct) {
        return mapWcProduct({
          ...wc[0],
          description: storeProduct.description,
          short_description: storeProduct.short_description,
        });
      }
    } catch {
      // Description fallback is non-critical; the product itself still loads.
    }
    return product;
  }
  return localProducts.find((product) => product.slug === slug && !isHiddenShopProduct(product)) || null;
}

export function getShopReviews(id, page) {
  return customClient.get(`/shop/products/${id}/reviews`, { page }, { cache: "no-store", anonymous: true });
}

export function submitShopReview(id, fields) {
  return customClient.post(`/shop/products/${id}/reviews`, fields, { retry: false });
}

export async function getShopCategories() {
  if (isLiveApi) {
    const wc = await customClient.get("/shop/categories");
    return [
      { slug: "all", label: "All Products", icon: "ri-store-3-line" },
      // WooCommerce always has a built-in "Uncategorized" term that every
      // product falls into by default until it's actually assigned a real
      // category — showing it as its own filter pill next to real
      // categories reads as a broken/empty category to a shopper, so it's
      // excluded here the same way local fixtures never included it.
      ...wc
        .filter((category) => category.slug !== "uncategorized" && !isHiddenShopCategory(category))
        .map(mapWcCategory),
    ];
  }
  return localShopCategories.filter((category) => !isHiddenShopCategory(category));
}

/**
 * Headless WooCommerce checkout. Creates a real WooCommerce order server-side
 * (connect767/v1/checkout, see connect767-cms's class-woocommerce.php) and
 * returns a URL to WooCommerce's native "pay for order" page — payment
 * itself is handled by whatever gateways are configured in WooCommerce
 * (Stripe, PayPal, etc.), not reimplemented here.
 *
 * Without a live backend, there's no real order to create, so this throws —
 * callers should catch and show a "connect a backend to check out" message.
 */
export async function validateCartCoupon(items, couponCode, email = "") {
  if (!isLiveApi) {
    throw new Error(
      "Coupon validation needs a live WordPress/WooCommerce backend — set VITE_WP_BASE_URL to enable it."
    );
  }
  return customClient.post("/checkout/coupon", {
    items: items.map((item) => ({ slug: item.slug, qty: item.qty, variationId: item.variationId })),
    couponCode: couponCode.trim(),
    email: email.trim(),
  });
}

export async function checkout(items, email, shipping, orderContext = {}) {
  if (!isLiveApi) {
    throw new Error(
      "Checkout needs a live WordPress/WooCommerce backend — set VITE_WP_BASE_URL to enable it."
    );
  }
  return customClient.post("/checkout", {
    items: items.map((item) => ({ slug: item.slug, qty: item.qty, variationId: item.variationId })),
    email,
    shipping,
    ...orderContext,
  });
}

export function getHostedCheckoutStatus({ orderId, accessToken }, signal) {
  return customClient.post("/checkout/hosted/status", { orderId, accessToken }, { signal });
}

/**
 * Embedded Stripe checkout — collects card details directly in the React
 * app (via Stripe's own Payment Element, see CheckoutPage.jsx) instead of
 * redirecting to WooCommerce's separate hosted page. `checkout()` above
 * still exists as the fallback for anyone who hasn't configured Stripe
 * yet, or for other payment methods.
 */
export async function getCheckoutConfig() {
  if (!isLiveApi) return { stripeEnabled: false, stripePublishableKey: "" };
  return customClient.get("/checkout/config");
}

export async function createPaymentIntent(items, email, shipping, orderContext = {}) {
  return customClient.post("/checkout/intent", {
    items: items.map((item) => ({ slug: item.slug, qty: item.qty, variationId: item.variationId })),
    email,
    shipping,
    ...orderContext,
  });
}

export async function confirmOrder(orderId, accessToken) {
  return customClient.post("/checkout/confirm", { orderId, accessToken });
}

/**
 * PayPal's counterpart to createPaymentIntent()/confirmOrder() above — same
 * cart -> WooCommerce order building server-side (class-paypal-checkout.php's
 * create_order()), just paid via PayPal's Smart Buttons (PaypalButton.jsx)
 * instead of Stripe's embedded Payment Element. Was never called from
 * CheckoutPage.jsx even though the backend route has existed all along,
 * which is why PayPal never showed up on Shop checkout.
 */
export async function createCartPaypalOrder(items, email, shipping, orderContext = {}) {
  return customClient.post("/checkout/paypal/order", {
    items: items.map((item) => ({ slug: item.slug, qty: item.qty, variationId: item.variationId })),
    email,
    shipping,
    ...orderContext,
  });
}

export async function captureCartPaypalOrder(orderId, accessToken) {
  return customClient.post("/checkout/paypal/capture", { orderId, accessToken });
}

export async function createCartLocalDominicaOrder(items, email, shipping, orderContext = {}) {
  return customClient.post("/checkout/local-dominica", {
    items: items.map((item) => ({ slug: item.slug, qty: item.qty, variationId: item.variationId })),
    email,
    shipping,
    ...orderContext,
  });
}

export async function createCartQuoteRequest(items, email, shipping, orderContext = {}) {
  return customClient.post("/checkout/quote", {
    items: items.map((item) => ({ slug: item.slug, qty: item.qty, variationId: item.variationId })),
    email,
    shipping,
    ...orderContext,
  });
}

// ---------- Directory (WordPress `listing` CPT) ----------

export async function getListings({ search = "" } = {}) {
  return loadListingCards(search, false);
}

async function loadListingCards(search, trending) {
  if (isLiveApi) {
    const results = [];
    let page = 1;

    // WordPress caps REST collections at 100 records per request. Walk every
    // page so an unfiltered directory—and a broad search—never silently omits
    // profiles after the first hundred.
    while (true) {
      let wp;
      try {
        wp = await wpClient.get("/listing", {
          per_page: 100,
          page,
          _fields: trending ? trendingFields : "id,slug,date_gmt,title,content,acf,listing_category_hierarchy,booking_price_unit,booking_rate_unit,booking_rate_rules,featured_image",
          status: "publish",
          search: search.trim() || undefined,
        }, { cache: "no-cache" });
      } catch (error) {
        // An exact multiple of 100 makes WordPress reject the next page
        // instead of returning an empty array. At least one prior page must
        // have succeeded before that response can safely mean "we're done."
        if (page > 1 && error?.status === 400 && error?.payload?.code === "rest_post_invalid_page_number") {
          break;
        }
        throw error;
      }
      for (const row of wp) {
        if (trending && row.acf?.tier === "Classified") {
          // Older and complimentary Classified grants use n/a or no payment field.
          const status = String(row.acf.payment_status || "n/a").trim().toLowerCase();
          if (status !== "paid" && status !== "n/a") continue;
        }
        results.push(mapListingCpt(row));
      }
      if (wp.length < 100) break;
      page += 1;
    }

    return results;
  }
  return localListings.map((listing) => {
    const detail = localListingDetails[listing.slug] || {};
    return {
      ...listing,
      parentCategorySlug: listing.categorySlug,
      logo: detail.logo || "",
      description: detail.description || "",
      tags: detail.tags || [],
      amenities: detail.amenities || [],
      industryLabel:
        listing.industryLabel || (listing.category?.includes("·")
          ? listing.category.split("·").slice(1).join("·").trim()
          : listing.category),
      searchText: createListingSearchText({
        title: listing.title,
        slug: listing.slug,
        category: listing.category,
        categorySlug: listing.categorySlug,
        industrySlug: listing.industrySlug,
        price: listing.price,
        location: listing.location,
        tier: listing.badge,
        verified: listing.verified ? "verified" : "",
        rating: listing.rating,
        reviews: detail.reviews || listing.reviews,
        education: listing.education,
        degreeType: listing.degreeType,
        experienceLevel: listing.experienceLevel,
        yearsExperience: listing.yearsExperience,
        description: detail.description,
        tags: detail.tags,
        amenities: detail.amenities,
        hours: detail.hours,
        contact: detail.contact,
        galleryText: (detail.gallery || []).map((image) => image.alt),
      }),
    };
  });
}

export async function getListingBySlug(slug) {
  if (isLiveApi) {
    // Profile metadata can be edited long after a listing is first
    // published (education, degree type, contact details, etc.).  Some
    // browsers and intermediary caches were reusing an older REST response,
    // which left those newly completed fields missing on existing profiles
    // even though WordPress already stored and exposed them.  A lightweight
    // revision query keeps the canonical endpoint unchanged while ensuring
    // every profile visit receives the current WordPress record.
    const wp = await wpClient.get(
      "/listing",
      {
        slug,
        _embed: 1,
        profileRevision: Date.now(),
      },
      {
        cache: "no-store",
      },
    );
    return wp[0] ? mapListingDetail(wp[0]) : null;
  }
  return localListingDetails[slug] || null;
}

/**
 * `listing_category` is hierarchical — 7 top-level categories (Services,
 * Products, Rentals, Eat & Drink, Events, Fitness, Other) with ~190 more
 * specific industries nested underneath each one (see src/data/industries.js
 * for the same taxonomy mirrored locally). Without `parent: 0`, WP returns
 * every term in the taxonomy — parents and children all flattened into one
 * alphabetically-sorted list — so `per_page: 50` filled up entirely with
 * child industries (their names sort earlier than most of the parents') and
 * the actual top-level categories never made it into the response at all.
 * That's what showed up as the category row not loading / a giant flat pile
 * of unrelated pills instead of the intended 7 categories.
 */
export async function getDirectoryCategories() {
  if (isLiveApi) {
    const wp = await wpClient.get("/listing_category", { per_page: 50, parent: 0 }, { cache: "no-cache" });
    // Drop industry slugs that ended up at the top level, then reconcile the
    // remaining terms with the canonical seven categories. This removes stale
    // duplicate parents such as `eat-drink` while keeping the functional
    // `eat-and-drink` category used by the industry selector.
    return canonicalDirectoryCategories(
      wp
        .filter((t) => !industrySlugSet.has(t.slug))
        .map((t) => ({ slug: t.slug, label: decodeEntities(t.name), icon: t.acf?.icon })),
    );
  }
  return localDirectoryCategories;
}

/**
 * Ranks listings against a few quiz answers ("AI Job Matching"-style flow —
 * see src/lib/matching.js for the scoring itself). Returns listings sorted
 * by matchScore, each with a `matchScore` (0–99) attached.
 */
export async function matchListings(criteria) {
  if (isLiveApi) {
    // `/match` returns ranking metadata, not complete WordPress listing
    // records. Hydrate its rows from the same mapper-backed collection used
    // by Browse Directory so AI results include the real featured cover photo
    // and its saved fit/position settings.
    const [rankedMatches, listings] = await Promise.all([
      customClient.post("/match", criteria),
      getListings(),
    ]);
    return hydrateMatchedListings(rankedMatches, listings);
  }
  const listings = await getListings();
  return matchListingsLocally(listings, criteria);
}

// ---------- Homepage ----------

// Refresh only the visible history entries. Never persist a paid entitlement in local history.
export async function getRecentListingBadges(slugs) {
  if (!isLiveApi || !slugs.length) return [];
  const rows = await wpClient.get("/listing", {
    slug: slugs.join(","),
    status: "publish",
    _fields: "id,slug,acf.tier,acf.payment_status,acf.verified",
  }, { cache: "no-cache" });
  return rows.map(mapListingCpt);
}

// Fetch card fields only, without embedding full profiles or unrelated storefront data.
const trendingFields = [
  "id,slug,title,content.rendered,listing_category_hierarchy,featured_image,booking_price_unit,booking_rate_unit",
  "acf.tier,acf.payment_status,acf.featured,acf.featured_until,acf.verified,acf.description",
  "acf.category_slug,acf.category_label,acf.location,acf.location_display,acf.rating,acf.review_count",
  "acf.years_experience,acf.years_experience_as_of_year,acf.cover_position,acf.cover_zoom,acf.cover_fit",
  "acf.gallery,acf.fallback_image,acf.booking_enabled,acf.booking_type,acf.booking_duration_minutes",
  "acf.booking_price_cents,acf.booking_price_unit,acf.booking_rate_unit",
].join(",");

export async function getFeaturedListings() {
  // Public tiers reflect membership expiry. A separate promotion can also
  // qualify a Free listing without shortening a Classified membership.
  const listings = await loadListingCards("", true);
  const eligible = new Map();
  for (const listing of listings) {
    if (listing.badge === "Classified" || listing.isFeatured) {
      eligible.set(listing.slug, listing);
    }
  }

  // Shuffle once per load so every profile has an equal chance to lead.
  // Switching tabs or scrolling keeps the same relative order.
  const cards = [...eligible.values()];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export async function getHomeCategories() {
  if (isLiveApi) {
    // Same `parent: 0` fix as getDirectoryCategories() above — without it
    // this returned whichever 8 terms (parent categories or individual
    // industries) happened to have the highest post counts, not the 7
    // top-level categories the homepage's "Trending" pills expect.
    const wp = await wpClient.get("/listing_category", {
      per_page: 50,
      parent: 0,
      orderby: "count",
      order: "desc",
    });
    // `href` is required by Hero.jsx's trending pills and Categories.jsx's
    // "Browse by category" grid (both do `/listings${cat.href}`) — without
    // it every category link resolved to the literal string
    // "/listingsundefined" instead of "/listings?category=<slug>".
    return canonicalHomeCategories(
      wp
        .filter((t) => !industrySlugSet.has(t.slug))
        .map((t) => ({
          slug: t.slug,
          label: decodeEntities(t.name),
          count: t.count,
          icon: t.acf?.icon,
        })),
    );
  }
  return localHomeCategories;
}

// ---------- Blog (WordPress `post`) ----------

export async function getBlogPosts({ limit } = {}) {
  if (isLiveApi) {
    const wp = await wpClient.get("/posts", { per_page: limit ?? 100, _embed: 1 });
    return wp.map(mapWpPost);
  }
  return limit == null ? localBlogPosts : localBlogPosts.slice(0, limit);
}

function normalizeRelatedTitle(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Find the published story connected to a directory listing.
 *
 * `relatedListingSlug` is authoritative and is editable on every WordPress
 * post. The title fallback immediately connects older spotlight articles
 * created before that field existed, provided the listing's full name appears
 * in the article title.
 */
export function findBlogPostForListing(posts, listing) {
  if (!listing?.slug || !Array.isArray(posts)) return null;

  const explicit = posts.find(
    (post) => String(post.relatedListingSlug || "").trim() === String(listing.slug).trim(),
  );
  if (explicit) return explicit;

  const listingTitle = normalizeRelatedTitle(listing.title);
  if (listingTitle.length < 4) return null;

  return (
    posts.find((post) => normalizeRelatedTitle(post.title).includes(listingTitle)) || null
  );
}

export async function getBlogPostForListing(listing) {
  return findBlogPostForListing(await getBlogPosts(), listing);
}

export async function getBlogCategories() {
  if (isLiveApi) {
    const wp = await wpClient.get("/categories", { per_page: 20 });
    return [
      { slug: "all", label: "All Posts", icon: "ri-apps-line" },
      // Real WP category terms don't carry an icon of their own — fall
      // back to a generic tag icon rather than leaving the pill's icon
      // slot empty, so the live-data pills still match the fixture ones
      // visually (see BlogPage.jsx / src/data/blog.js).
      ...wp.map((c) => ({ slug: c.slug, label: c.name, icon: "ri-price-tag-3-line" })),
    ];
  }
  return localBlogCategories;
}

export async function getBlogPostBySlug(slug) {
  if (isLiveApi) {
    const wp = await wpClient.get("/posts", { slug, _embed: 1 });
    return wp[0] ? mapWpPost(wp[0], { detail: true }) : null;
  }
  return localBlogPosts.find((p) => p.slug === slug) || null;
}

export async function getRelatedBlogPosts(post, limit = 3) {
  if (isLiveApi) {
    const wp = await wpClient.get("/posts", {
      categories: post.categoryId,
      exclude: post.id,
      per_page: limit,
      _embed: 1,
    });
    return wp.map(mapWpPost);
  }
  return getRelatedPosts(post, limit);
}

// ---------- Write endpoints (auth / submissions) ----------

// Photo-heavy listing submissions routinely exceed the generic 30-second API
// timeout on mobile connections because WordPress also creates image sizes
// before responding. Give uploads enough time to finish without changing the
// faster timeout used by ordinary API calls.
const LISTING_UPLOAD_TIMEOUT_MS = 180000;

/**
 * Add Listing wizard submission. Signed-in owners save a private listing
 * before completing its settings. A new owner's final submission saves
 * the listing and starts their account session in one request.
 *
 * Builds real multipart/form-data (not JSON) whenever any files are
 * present, so the logo/cover photo/gallery images actually reach the
 * server as binary uploads — class-rest-listings.php stores them in the
 * WordPress Media Library via media_handle_upload()/media_handle_sideload().
 */
function submissionGuard(signal) {
  const token = getStoredToken();
  return () => {
    if (signal?.aborted || token !== getStoredToken()) throw new DOMException("Account changed.", "AbortError");
  };
}

export async function submitListing(form, { onCreated, account, clientDraftId, signal } = {}) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    if (account) await register({ ...account, accountType: "business" });
    return { id: "local-preview", status: "pending" };
  }

  const payload = new FormData();
  const textFields = [
    "businessName",
    "category",
    "priceTier",
    "description",
    "tags",
    "location",
    "phone",
    "email",
    "website",
    "instagram",
    "facebook",
    "youtube",
    "twitter",
    "whatsapp",
    "education",
    "degreeType",
    "experienceLevel",
    "yearsExperience",
    "amenities",
    "tier",
    "logoPosition",
    "logoZoom",
    "coverPosition",
    "coverZoom",
    "coverFit",
  ];
  textFields.forEach((key) => {
    const value = key === "coverFit" && form[key] === "cover" ? "manual-cover" : form[key];
    if (value) payload.append(key, value);
  });

  // Boolean fields must always be submitted, including the unchecked state.
  // Omitting false would leave an earlier storefront choice saved forever.
  payload.append("sellProducts", form.sellProducts ? "1" : "0");


  if (form.logoFile) payload.append("logo", form.logoFile);
  if (form.photoFile) payload.append("coverPhoto", form.photoFile);
  (form.galleryFiles || []).forEach((file) => payload.append("gallery[]", file));

  const guard = submissionGuard(signal);
  guard();
  if (clientDraftId) {
    payload.append("clientDraftId", clientDraftId);
    payload.append("baseRevision", "0");
    appendMediaManifest(payload, form);
  }
  if (account) {
    payload.append("registrationName", account.name.trim());
    payload.append("registrationEmail", account.email.trim());
    payload.append("registrationPassword", account.password);
    payload.append("registrationAgreed", account.agree ? "1" : "0");
    payload.append("bookingSettings", JSON.stringify(listingBookingPayload(form)));
    const result = await customClient.post("/listings/register", payload, {
      anonymous: true, signal,
      timeoutMs: LISTING_UPLOAD_TIMEOUT_MS,
    });
    guard();
    applyAuthResponse(result);
    return result;
  }

  if (clientDraftId) payload.append("bookingSettings", JSON.stringify(listingBookingPayload(form)));
  const created = await customClient.post("/listings", payload, {
    signal,
    timeoutMs: LISTING_UPLOAD_TIMEOUT_MS,
  });
  guard();
  // Only a successful creation can advance an older CMS to booking.
  // A partial upload error can also carry an ID, but it is not a receipt.
  if (!Number.isSafeInteger(created?.id) || created.id < 1) throw new Error("Listing creation could not be confirmed.");
  if (created.bookingSaved) {
    if (created.clientDraftId !== clientDraftId || created.revision !== 1) throw new Error("Check your dashboard before retrying.");
    return created;
  }
  await onCreated?.(created);
  guard();
  const settings = await saveBookingSettings(created.id, form, { completeDraft: true, signal });
  guard();
  void refreshCurrentUser().catch(() => null);
  return settings?.listingStatus
    ? { ...created, status: settings.listingStatus, publicationPending: settings.publicationPending, slug: settings.slug || created?.slug }
    : created;
}

/**
 * Bookings live behind their own endpoint (class-rest-listings.php's
 * /listings/{id}/booking), not the listing create/update payload — so it has
 * to be a second call. Appending `bookingEnabled` to the listing FormData
 * looks like it works and silently does nothing, because update() never reads
 * that key.
 *
 * Deliberately non-fatal: a listing that saved but whose booking flag didn't
 * shouldn't report the whole submission as failed. The toggle is one click to
 * retry; a lost listing is not.
 */
/**
 * Public booking request against a listing.
 *
 * Backed by class-rest-bookings.php, which has existed all along — the
 * frontend simply never had a form, so turning bookings on did nothing
 * visible on the profile. The endpoint re-checks `booking_enabled` server
 * side and rejects the request if the owner has since switched it off.
 */
export async function submitBooking(slug, payload) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { id: "local-preview", status: "pending" };
  }
  return customClient.post(`/listings/${slug}/bookings`, payload);
}

export async function createBookingCheckout(bookingId, accessToken) {
  return customClient.post(`/bookings/${bookingId}/checkout`, { accessToken });
}

export async function confirmBookingPayment(bookingId, accessToken) {
  return customClient.post(`/bookings/${bookingId}/confirm`, { accessToken });
}

export async function createBookingPaypalOrder(bookingId, accessToken) {
  return customClient.post(`/bookings/${bookingId}/paypal-order`, { accessToken });
}

export async function captureBookingPaypalOrder(bookingId, accessToken) {
  return customClient.post(`/bookings/${bookingId}/paypal-capture`, { accessToken });
}

export async function submitReview(slug, { rating, name, text }) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { id: "local-preview", status: "pending" };
  }
  return customClient.post(`/listings/${slug}/reviews`, { stars: rating, name, text });
}

export async function getStorefrontReviews(slug) {
  if (!isLiveApi) return [];
  return customClient.get(`/storefronts/${slug}/reviews`);
}

export async function submitStorefrontReview(slug, { rating, name, text }) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    return {
      id: `local-store-review-${Date.now()}`,
      name,
      rating,
      text,
      submittedAt: new Date().toISOString(),
    };
  }
  return customClient.post(`/storefronts/${slug}/reviews`, { stars: rating, name, text });
}

/**
 * Change an existing listing's plan from the account dashboard.
 *
 * When payment is required, open Classified checkout while the listing
 * retains its current plan and status until payment is verified.
 */
export async function setListingTier(listingId, tier) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { id: listingId, tier, paymentRequired: tier === "classified" };
  }
  return customClient.post(`/listings/${listingId}/tier`, { tier });
}

function listingBookingPayload(form) {
  const dollars = Number(form.bookingPrice || 0);
  const bookingType = normalizeBookingType(form.bookingType);
  const bookingPriceUnit = normalizeBookingPriceUnit(form.bookingPriceUnit, bookingType);
  const freeMeeting = isFreeMeetingPricing(bookingType, bookingPriceUnit);
  const hasPaidRate = hasPaidBookingRate(form);
  return {
    enabled: form.bookingEnabled ? 1 : 0,
    hideContactInfo: form.bookingEnabled && hasPaidRate ? 1 : 0,
    bookingType,
    bookingPriceCents: !freeMeeting && Number.isFinite(dollars) ? Math.max(0, Math.round(dollars * 100)) : 0,
    bookingRentalRateUnit: normalizeRentalRateUnit(form.bookingRentalRateUnit, form.bookingType),
    bookingRateRules: freeMeeting ? [] : normalizeBookingRateRules(form.bookingRateRules),
    bookingDurationMinutes: Number(form.bookingDurationMinutes) || 30,
    bookingPriceUnit,
    bookingMaxDurationMinutes: Number(form.bookingMaxDurationMinutes) || 120,
    bookingMeetingUrl: form.bookingMeetingUrl || "",
    bookingMeetingInstructions: form.bookingMeetingInstructions || "",
    ...(!freeMeeting || form.sellProducts ? {
      bookingPayoutMethod: form.bookingPayoutMethod || "",
      bookingPayoutAccountName: form.bookingPayoutAccountName || "",
      bookingPayoutBankName: form.bookingPayoutBankName || "",
      bookingPayoutBankCountry: form.bookingPayoutBankCountry || "",
      bookingPayoutAccountNumber: form.bookingPayoutAccountNumber || "",
      bookingPayoutRoutingNumber: form.bookingPayoutRoutingNumber || "",
      bookingPayoutSwiftCode: form.bookingPayoutSwiftCode || "",
      bookingPayoutDigitalProvider: form.bookingPayoutDigitalProvider || "",
      bookingPayoutDigitalAccount: form.bookingPayoutDigitalAccount || "",
    } : {}),
  };
}

export async function saveBookingSettings(listingId, form, { completeDraft = false, baseRevision, clientDraftId, signal } = {}) {
  if (!listingId) return;
  const payload = listingBookingPayload(form);
  if (completeDraft) payload.completeDraft = true;
  if (clientDraftId) Object.assign(payload, { baseRevision, clientDraftId });
  return customClient.post(`/listings/${listingId}/booking`, payload, { signal });
}

export async function getBookingSettings(listingId) {
  if (!isLiveApi) {
    return {
      bookingEnabled: false,
      hideContactInfo: false,
      phone: "",
      email: "",
      website: "",
      instagram: "",
      facebook: "",
      youtube: "",
      twitter: "",
      whatsapp: "",
      bookingType: "appointment",
      bookingPriceCents: 0,
      bookingRentalRateUnit: "night",
      bookingRateRules: [],
      bookingDurationMinutes: 30,
      bookingPriceUnit: "appointment",
      bookingMaxDurationMinutes: 120,
      bookingMeetingUrl: "",
      bookingMeetingInstructions: "",
      bookingPayoutMethod: "",
      bookingPayoutAccountName: "",
      bookingPayoutBankName: "",
      bookingPayoutBankCountry: "Dominica",
      bookingPayoutAccountNumber: "",
      bookingPayoutRoutingNumber: "",
      bookingPayoutSwiftCode: "",
      bookingPayoutDigitalProvider: "",
      bookingPayoutDigitalAccount: "",
    };
  }
  return customClient.get(`/listings/${listingId}/booking`);
}

export function getListingMedia(listingId) {
  return customClient.get(`/listings/${listingId}/media`, {}, { cache: "no-store" });
}

export async function saveListingMedia(listingId, form, initialMedia) {
  const payload = new FormData();
  const removeLogo = Boolean(initialMedia.logo && !form.logoPreview && !form.logoFile);
  const removeCover = Boolean(initialMedia.coverPhoto && !form.photoPreview && !form.photoFile);
  if (form.logoFile) payload.append("logo", form.logoFile);
  if (form.photoFile) payload.append("coverPhoto", form.photoFile);
  if (removeLogo) payload.append("removeLogo", "1");
  if (removeCover) payload.append("removeCover", "1");

  const cropFields = [
    ...(!removeLogo && (form.logoPreview || form.logoFile) ? ["logoPosition", "logoZoom"] : []),
    ...(!removeCover && (form.photoPreview || form.photoFile) ? ["coverPosition", "coverZoom", "coverFit"] : []),
  ];
  for (const field of cropFields) {
    const value = form[field];
    if (value != null && String(value) !== String(initialMedia[field])) {
      payload.append(field, field === "coverFit" && value === "cover" ? "manual-cover" : value);
    }
  }

  const originalGallery = initialMedia.gallery || [];
  const keptUrls = new Set(form.galleryPreviews || originalGallery.map(({ url }) => url));
  const keptGallery = originalGallery.filter(({ url }) => keptUrls.has(url));
  const galleryFiles = form.galleryFiles || [];
  if (keptGallery.length !== originalGallery.length || galleryFiles.length) {
    payload.append("galleryBase", JSON.stringify(originalGallery.map(({ url }) => url)));
    payload.append("existingGallery", JSON.stringify(keptGallery));
    for (const file of galleryFiles) payload.append("gallery[]", file);
  }

  if (payload.keys().next().done) return initialMedia;
  const saved = await customClient.post(`/listings/${listingId}/media`, payload, {
    timeoutMs: LISTING_UPLOAD_TIMEOUT_MS,
  });
  if (removeLogo || form.logoFile || payload.has("logoPosition") || payload.has("logoZoom")) {
    await refreshCurrentUser().catch(() => null);
  }
  return saved;
}

/**
 * Edit an existing listing — AddListingPage.jsx reuses the submission
 * wizard in "edit mode" (route /listings/:slug/edit) rather than a
 * separate form. Hits connect767/v1/listings/{id} (POST, not PUT/PATCH —
 * see class-rest-listings.php's update() docblock for why: PHP only
 * populates $_FILES for POST, so a replaced logo/cover photo needs it).
 */
export async function updateListing(id, form, { completeDraft = false, baseRevision, clientDraftId, baseForm, signal } = {}) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return { id, status: "pending" };
  }

  const payload = new FormData();
  const textFields = [
    "businessName",
    "category",
    "priceTier",
    "description",
    "tags",
    "location",
    "phone",
    "email",
    "website",
    "instagram",
    "facebook",
    "youtube",
    "twitter",
    "whatsapp",
    "education",
    "degreeType",
    "experienceLevel",
    "yearsExperience",
    "amenities",
    "logoPosition",
    "logoZoom",
    "coverPosition",
    "coverZoom",
    "coverFit",
  ];
  textFields.forEach((key) => {
    const value = key === "coverFit" && form[key] === "cover" ? "manual-cover" : form[key];
    if (value) payload.append(key, value);
  });

  // Persist the storefront choice on edits as well as new submissions.
  payload.append("sellProducts", form.sellProducts ? "1" : "0");
  const guard = submissionGuard(signal);
  guard();
  if (completeDraft) payload.append("completeDraft", "1");
  if (completeDraft && clientDraftId) {
    payload.append("clientDraftId", clientDraftId);
    payload.append("baseRevision", String(baseRevision));
    payload.append("tier", form.tier);
    payload.append("bookingSettings", JSON.stringify(listingBookingPayload(form)));
    appendMediaManifest(payload, form, baseForm);
  } else if (Array.isArray(form.galleryPreviews)) {
    const existing = form.galleryPreviews.filter((url) => /^https?:\/\//i.test(url)).map((url) => ({
      url,
      alt: form.galleryAltByUrl?.[url] || "",
    }));
    payload.append("existingGallery", JSON.stringify(existing));
  }


  if (form.logoFile) payload.append("logo", form.logoFile);
  if (form.photoFile) payload.append("coverPhoto", form.photoFile);
  (form.galleryFiles || []).forEach((file) => payload.append("gallery[]", file));

  const updated = await customClient.post(`/listings/${id}`, payload, {
    signal,
    timeoutMs: LISTING_UPLOAD_TIMEOUT_MS,
  });
  guard();
  if (completeDraft && clientDraftId) {
    if (!updated?.bookingSaved || updated.revision !== baseRevision + 1 ||
      updated.clientDraftId !== clientDraftId || Number(updated.id) !== Number(id)) {
      throw new Error("Your submission could not be confirmed. Check your dashboard before retrying.");
    }
    // Avatar refresh is independent of the committed listing.
    void refreshCurrentUser().catch(() => null);
    return updated;
  }
  const settings = await saveBookingSettings(id, form, { completeDraft, signal });
  guard();
  void refreshCurrentUser().catch(() => null);
  return settings?.listingStatus
    ? { ...updated, status: settings.listingStatus, publicationPending: settings.publicationPending, slug: settings.slug || updated.slug }
    : updated;
}

export function resumeSavedListingDraft(id, { signal } = {}) {
  return customClient.post(`/listings/${encodeURIComponent(id)}/resume`, {}, { signal, cache: "no-store" });
}

export async function lookupServerListingDraft(clientDraftId, { signal } = {}) {
  const result = await customClient.get("/listings/draft", { clientDraftId }, { signal, cache: "no-store", retry: false });
  if (result?.draft === undefined) throw new Error("The account draft could not be verified.");
  return result.draft;
}

export function deleteServerListingDraft(id, clientDraftId, baseRevision, { signal } = {}) {
  return customClient.del(`/listings/${encodeURIComponent(id)}/draft`, {
    body: JSON.stringify({ clientDraftId, baseRevision }), cache: "no-store", signal,
  });
}

function appendMediaManifest(payload, form, base) {
  const media = {
    logo: form.logoFile ? "replace" : base?.logoPreview && form.logoPreview === "" ? "remove" : "keep",
    coverPhoto: form.photoFile ? "replace" : base?.photoPreview && form.photoPreview === "" ? "remove" : "keep",
  };
  if (Array.isArray(form.galleryPreviews)) {
    const gallery = draftGallery(form);
    if (gallery.length || base?.galleryPreviews?.length) media.gallery = gallery;
  }
  payload.append("media", JSON.stringify(media));
}

export async function saveServerListingDraft({
  clientDraftId, listingId, form, step, includeUploads = false, baseRevision = 0,
  operationId = createListingDraftId(), baseForm, signal,
}) {
  if (!isLiveApi) return null;
  if (!isListingDraftId(clientDraftId) || !Number.isSafeInteger(baseRevision) || (listingId && !baseRevision)) {
    throw new Error("Reload the account draft before saving.");
  }
  const safeForm = safeDraftFields(form);
  if (!includeUploads) {
    if (form.logoFile) for (const key of ["logoPosition", "logoZoom"]) delete safeForm[key];
    if (form.photoFile) for (const key of ["coverPosition", "coverZoom", "coverFit"]) delete safeForm[key];
  }
  const draft = { clientDraftId, listingId: listingId || undefined, step, form: safeForm, baseRevision, operationId };
  const options = { cache: "no-store", invalidatesCache: false, signal };
  if (!includeUploads) return customClient.post("/listings/draft", draft, options);
  const payload = new FormData();
  for (const [key, value] of Object.entries(draft)) {
    if (value !== undefined) payload.append(key, key === "form" ? JSON.stringify(value) : String(value));
  }
  if (form.logoFile) payload.append("logo", form.logoFile);
  if (form.photoFile) payload.append("coverPhoto", form.photoFile);
  (form.galleryFiles || []).forEach((file) => payload.append("gallery[]", file));
  appendMediaManifest(payload, form, baseForm);
  return customClient.post("/listings/draft", payload, { ...options, timeoutMs: LISTING_UPLOAD_TIMEOUT_MS });
}

/**
 * Powers the account dashboard (DashboardPage.jsx). In local/demo mode
 * there's no backend to have actually persisted a prior submission to, so
 * this always returns an empty list rather than fabricating fake "your
 * listings" data — the dashboard shows an explanatory empty state instead.
 */
export async function getMyListings() {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return [];
  }
  return customClient.get("/listings/mine", {}, { cache: "no-store" });
}

export async function getMyBookings() {
  if (!isLiveApi) return [];
  return customClient.get("/bookings/mine");
}

export async function setBookingStatus(bookingId, status) {
  if (!isLiveApi) return { id: bookingId, status };
  return customClient.post(`/bookings/${bookingId}/status`, { status });
}

export async function setBookingArchived(bookingId, archived) {
  if (!isLiveApi) return { id: bookingId, archived, canArchive: !archived };
  return customClient.post(`/bookings/${bookingId}/archive`, { archived });
}

export async function deleteRejectedBooking(bookingId) {
  if (!isLiveApi) return { id: bookingId, deleted: true };
  return customClient.del(`/bookings/${bookingId}`);
}

export async function deleteRejectedBookings(bookingIds) {
  const ids = [...new Set((bookingIds || []).map(Number).filter(Number.isFinite))];
  const results = await Promise.allSettled(ids.map((id) => deleteRejectedBooking(id)));
  const failures = results.filter((result) => result.status === "rejected");

  if (failures.length > 0) {
    const error = new Error(
      `${failures.length} rejected booking${failures.length === 1 ? "" : "s"} could not be deleted.`,
    );
    error.failures = failures;
    throw error;
  }

  return results.map((result) => result.value);
}

export async function requestBookingCashout(bookingId) {
  if (!isLiveApi) {
    return { bookingId, ownerPayoutStatus: "requested" };
  }
  return customClient.post(`/bookings/${bookingId}/cashout`, {});
}

// ---------- Private listing messages ----------

// A small in-memory conversation keeps the full inbox usable in Vite's local
// demo mode. Live sites always use the authenticated WordPress endpoints.
let localMessageThreads = [
  {
    id: "preview-1",
    listingId: 1,
    listingTitle: "Crown to Sole",
    listingSlug: "crown-to-sole",
    bookingId: 0,
    otherParticipant: "Crown to Sole",
    lastMessage: "Yes, Saturday afternoon is available. What time works for you?",
    lastMessageAt: new Date(Date.now() - 12 * 60 * 1000).toISOString(),
    unread: true,
    messages: [
      {
        id: "preview-message-1",
        body: "Hi, I would like to ask about an appointment this weekend.",
        senderName: "You",
        mine: true,
        createdAt: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
      },
      {
        id: "preview-message-2",
        body: "Yes, Saturday afternoon is available. What time works for you?",
        senderName: "Crown to Sole",
        mine: false,
        createdAt: new Date(Date.now() - 12 * 60 * 1000).toISOString(),
      },
    ],
  },
];

const localMessageSummary = (message) => message?.body || (message?.attachments?.length ? "Sent an attachment" : "");

const localThreadSummary = ({ messages, ...thread }) => {
  const latest = messages[messages.length - 1];
  return {
    ...thread,
    lastMessage: localMessageSummary(latest) || thread.lastMessage || "",
    lastMessageAt: latest?.createdAt || thread.lastMessageAt || "",
  };
};

export async function getMessageThreads() {
  if (!isLiveApi) return localMessageThreads.map(localThreadSummary);
  return customClient.get("/messages/threads");
}

export async function getMessageThread(threadId) {
  if (!isLiveApi) {
    const thread = localMessageThreads.find((item) => String(item.id) === String(threadId));
    if (!thread) throw new Error("Conversation not found.");
    thread.unread = false;
    return { ...thread, messages: [...thread.messages] };
  }
  return customClient.get(`/messages/threads/${threadId}`);
}

const localAttachment = (file, index) => ({
  id: `preview-attachment-${Date.now()}-${index}`,
  name: file.name,
  url: URL.createObjectURL(file),
  mimeType: file.type || "application/octet-stream",
  size: file.size,
  isImage: file.type.startsWith("image/"),
});

const messageFormData = (message, attachments = [], extra = {}) => {
  const form = new FormData();
  form.append("message", message);
  Object.entries(extra).forEach(([key, value]) => form.append(key, String(value)));
  attachments.forEach((file) => form.append("attachments[]", file));
  return form;
};

export async function startMessageThread({ listingSlug, listingTitle, bookingId = 0, message, attachments = [] }) {
  if (!isLiveApi) {
    const user = getStoredUser();
    const createdAt = new Date().toISOString();
    const previewAttachments = attachments.map(localAttachment);
    const thread = {
      id: `preview-${Date.now()}`,
      listingId: 0,
      listingTitle: listingTitle || "Directory listing",
      listingSlug,
      bookingId,
      otherParticipant: listingTitle || "Listing owner",
      lastMessage: message,
      lastMessageAt: createdAt,
      unread: false,
      messages: [{
        id: `preview-message-${Date.now()}`,
        body: message,
        attachments: previewAttachments,
        senderName: user?.name || "You",
        mine: true,
        createdAt,
      }],
    };
    localMessageThreads = [thread, ...localMessageThreads];
    return thread;
  }
  if (attachments.length) {
    return customClient.post("/messages/threads", messageFormData(message, attachments, { listingSlug, bookingId }));
  }
  return customClient.post("/messages/threads", { listingSlug, bookingId, message });
}

export async function sendMessage(threadId, message, attachments = []) {
  if (!isLiveApi) {
    const thread = localMessageThreads.find((item) => String(item.id) === String(threadId));
    if (!thread) throw new Error("Conversation not found.");
    const user = getStoredUser();
    const created = {
      id: `preview-message-${Date.now()}`,
      body: message,
      attachments: attachments.map(localAttachment),
      senderName: user?.name || "You",
      mine: true,
      createdAt: new Date().toISOString(),
    };
    thread.messages.push(created);
    thread.lastMessage = localMessageSummary(created);
    thread.lastMessageAt = created.createdAt;
    thread.unread = false;
    return created;
  }
  if (attachments.length) {
    return customClient.post(`/messages/threads/${threadId}`, messageFormData(message, attachments));
  }
  return customClient.post(`/messages/threads/${threadId}`, { message });
}

export async function markMessageThreadRead(threadId) {
  if (!isLiveApi) {
    const thread = localMessageThreads.find((item) => String(item.id) === String(threadId));
    if (thread) thread.unread = false;
    return { id: threadId, unread: false };
  }
  return customClient.post(`/messages/threads/${threadId}/read`, {});
}

export async function getUnreadMessageCount() {
  if (!isLiveApi) return { count: localMessageThreads.filter((item) => item.unread).length };
  return customClient.get("/messages/unread-count");
}

// ---------- Vendor marketplace ("Buy" cards on a directory listing) ----------
// See connect767-cms's class-rest-vendor-products.php for the matching
// backend routes. These were previously imported by ListingProducts.jsx
// (the public storefront) and VendorProductsPanel.jsx (the dashboard's
// "Products & services" tab) but never actually defined here, which meant
// every call — including the dashboard's own "Active"/"Hidden" toggle — hit
// a `TypeError: ... is not a function` at runtime and silently failed. That
// TypeError happening inside getListingProducts()'s uncaught call (nothing
// wraps the call itself in try/catch, only the resulting promise) is also
// why the "Buy" section — and the PayPal button inside it — never rendered
// at all on a listing profile: the products fetch never got the chance to
// resolve or reject, it just threw.

/** Public "Buy" cards on a listing's profile — only ever active products. */
export async function getListingProducts(slug) {
  if (!isLiveApi) return [];
  return customClient.get(`/listings/${slug}/products`, { store: getStoreCountryCode() });
}

export async function getStorefrontSettings(slug) {
  if (!isLiveApi) return null;
  // Store design edits must be visible immediately after publishing. A unique
  // query value prevents an intermediary from serving the previous layout.
  return customClient.get(`/listings/${slug}/storefront-settings`, { storefrontRevision: Date.now() });
}

export async function getMyStorefrontSettings(listingId) {
  if (!isLiveApi) {
    try {
      const saved = localStorage.getItem(`c767_storefront_settings:${listingId}`);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  }
  return customClient.get(`/vendor-storefronts/${listingId}`);
}

export async function updateMyStorefrontSettings(listingId, form) {
  const payload = {};
  ["headline", "welcomeText", "accentColor", "aboutText", "shippingMessage", "policies", "productGrid", "imageRatio", "cardCorners", "contentWidth", "defaultTab"].forEach((key) => {
    payload[key] = form[key] ?? "";
  });
  payload.featuredProductIds = form.featuredProductIds || [];
  payload.productOrder = form.productOrder || [];
  [
    "bookingPayoutMethod",
    "bookingPayoutAccountName",
    "bookingPayoutBankName",
    "bookingPayoutBankCountry",
    "bookingPayoutAccountNumber",
    "bookingPayoutRoutingNumber",
    "bookingPayoutSwiftCode",
    "bookingPayoutDigitalProvider",
    "bookingPayoutDigitalAccount",
  ].forEach((key) => { payload[key] = form[key] ?? ""; });

  if (!isLiveApi) {
    try {
      localStorage.setItem(`c767_storefront_settings:${listingId}`, JSON.stringify(payload));
    } catch {
      // Preview persistence is best-effort when storage is unavailable.
    }
    return payload;
  }
  return customClient.post(`/vendor-storefronts/${listingId}`, payload);
}

/** Dashboard "Products & services" — every product the current user owns, active or not. */
export async function getMyVendorProducts() {
  if (!isLiveApi) return [];
  return customClient.get("/vendor-products/mine");
}

export async function createVendorProduct(form) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return { id: `local-preview-${Date.now()}` };
  }
  const payload = new FormData();
  payload.append("listingId", form.listingId);
  payload.append("name", form.name);
  payload.append("priceCents", form.priceCents);
  if (form.description) payload.append("description", form.description);
  if (form.fulfillmentMode) payload.append("fulfillmentMode", form.fulfillmentMode);
  if (form.shippingFeeCents !== undefined) payload.append("shippingFeeCents", form.shippingFeeCents);
  if (form.pickupInstructions !== undefined) payload.append("pickupInstructions", form.pickupInstructions);
  if (form.sku !== undefined) payload.append("sku", form.sku);
  if (form.category !== undefined) payload.append("category", form.category);
  if (form.storeAvailability !== undefined) payload.append("storeAvailability", form.storeAvailability);
  if (form.productType !== undefined) payload.append("productType", form.productType);
  if (form.trackStock !== undefined) payload.append("trackStock", form.trackStock ? "1" : "0");
  if (form.stockQuantity !== undefined) payload.append("stockQuantity", form.stockQuantity);
  if (form.lowStockThreshold !== undefined) payload.append("lowStockThreshold", form.lowStockThreshold);
  if (form.variants !== undefined) payload.append("variants", JSON.stringify(form.variants || []));
  if (form.imageFile) payload.append("image", form.imageFile);
  return customClient.post("/vendor-products", payload);
}

/** Also used for the dashboard's quick "Active"/"Hidden" toggle (just sends `active`). */
export async function updateVendorProduct(id, form) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return { id, ...form };
  }
  const payload = new FormData();
  if (form.name !== undefined) payload.append("name", form.name);
  if (form.priceCents !== undefined) payload.append("priceCents", form.priceCents);
  if (form.description !== undefined) payload.append("description", form.description);
  if (form.fulfillmentMode !== undefined) payload.append("fulfillmentMode", form.fulfillmentMode);
  if (form.shippingFeeCents !== undefined) payload.append("shippingFeeCents", form.shippingFeeCents);
  if (form.pickupInstructions !== undefined) payload.append("pickupInstructions", form.pickupInstructions);
  if (form.sku !== undefined) payload.append("sku", form.sku);
  if (form.category !== undefined) payload.append("category", form.category);
  if (form.storeAvailability !== undefined) payload.append("storeAvailability", form.storeAvailability);
  if (form.productType !== undefined) payload.append("productType", form.productType);
  if (form.trackStock !== undefined) payload.append("trackStock", form.trackStock ? "1" : "0");
  if (form.stockQuantity !== undefined) payload.append("stockQuantity", form.stockQuantity);
  if (form.lowStockThreshold !== undefined) payload.append("lowStockThreshold", form.lowStockThreshold);
  if (form.variants !== undefined) payload.append("variants", JSON.stringify(form.variants || []));
  if (form.active !== undefined) payload.append("active", form.active ? "1" : "0");
  if (form.imageFile) payload.append("image", form.imageFile);
  return customClient.post(`/vendor-products/${id}`, payload);
}

export async function deleteVendorProduct(id) {
  if (!isLiveApi) return { id, deleted: true };
  return customClient.del(`/vendor-products/${id}`);
}

/** Dashboard "Sales" — read-only, for manual payout bookkeeping. */
export async function getMyVendorOrders() {
  if (!isLiveApi) return [];
  return customClient.get("/vendor-orders/mine");
}

export async function getMyAccountOrders(page = 1) {
  if (!isLiveApi) return { orders: [], hasMore: false };
  return customClient.get("/account/orders", { page });
}

export async function updateMyVendorOrder(id, form) {
  if (!isLiveApi) return { id, ...form };
  return customClient.post(`/vendor-orders/${id}`, form);
}

export async function getMyVendorAnalytics() {
  if (!isLiveApi) return { storeViews: 0, productViews: 0, activeProducts: 0, orders: 0, revenueCents: 0, feesCents: 0, payoutsCents: 0 };
  return customClient.get("/vendor-analytics/mine");
}

export async function recordStorefrontView(slug) {
  if (!isLiveApi) return null;
  return customClient.post(`/listings/${slug}/storefront-view`, {});
}

export async function recordVendorProductView(productId) {
  if (!isLiveApi) return null;
  return customClient.post(`/vendor-products/${productId}/view`, {});
}

export async function getVendorProductReviews(productId) {
  if (!isLiveApi) return [];
  return customClient.get(`/vendor-products/${productId}/reviews`);
}

export async function submitVendorProductReview(productId, form) {
  if (!isLiveApi) return { id: `preview-review-${Date.now()}`, verified: true };
  return customClient.post(`/vendor-products/${productId}/reviews`, form);
}

/** Card payment for a vendor product — see PaypalButton's sibling Stripe path in ListingProducts.jsx. */
export async function createVendorProductCheckout(productId, { name, email, fulfillmentMethod, shipping, quantity, variantId }) {
  if (!isLiveApi) {
    throw new Error("Checkout needs a live WordPress backend — set VITE_WP_BASE_URL to enable it.");
  }
  return customClient.post(`/vendor-products/${productId}/checkout`, {
    name,
    email,
    fulfillmentMethod,
    shipping,
    quantity,
    variantId,
    storeCountry: getStoreCountryCode(),
  });
}

export async function confirmVendorOrder(orderId, accessToken) {
  if (!isLiveApi) return { status: "paid", orderId };
  return customClient.post(`/vendor-orders/${orderId}/confirm`, { accessToken });
}

/** PayPal's counterpart to createVendorProductCheckout() — see PaypalButton.jsx. */
export async function createVendorProductPaypalOrder(productId, { name, email, fulfillmentMethod, shipping, quantity, variantId }) {
  if (!isLiveApi) {
    throw new Error("Checkout needs a live WordPress backend — set VITE_WP_BASE_URL to enable it.");
  }
  return customClient.post(`/vendor-products/${productId}/paypal-order`, {
    name,
    email,
    fulfillmentMethod,
    shipping,
    quantity,
    variantId,
    storeCountry: getStoreCountryCode(),
  });
}

export async function captureVendorProductPaypalOrder(orderId, accessToken) {
  if (!isLiveApi) return { status: "paid", orderId };
  return customClient.post(`/vendor-orders/${orderId}/paypal-capture`, { accessToken });
}

// ---------- Classified listing fee ($40/yr — embedded Stripe + PayPal) ----------
// See connect767-cms's class-stripe-listing-checkout.php. The backend side
// of this was fully built (embedded PaymentIntent + PayPal order, same
// pattern as the vendor marketplace above) but AddListingPage.jsx never
// actually called any of it — every Classified submission went out with
// `payment_status: 'unpaid'` and no way to pay, silently falling back to
// "we'll follow up about billing." These four calls are what
// AddListingPage.jsx's payment step (after a Classified submission) uses.

export async function createListingPaymentIntent(listingId) {
  if (!isLiveApi) {
    throw new Error("Payment needs a live WordPress backend — set VITE_WP_BASE_URL to enable it.");
  }
  return customClient.post("/listings/payment-intent", { listingId });
}

export async function confirmListingPayment(listingId) {
  if (!isLiveApi) return { status: "paid", listingId };
  return customClient.post("/listings/payment-confirm", { listingId });
}

export async function createListingPaypalOrder(listingId) {
  if (!isLiveApi) {
    throw new Error("Payment needs a live WordPress backend — set VITE_WP_BASE_URL to enable it.");
  }
  return customClient.post("/listings/paypal-order", { listingId });
}

export async function captureListingPaypalOrder(listingId) {
  if (!isLiveApi) return { status: "paid", listingId };
  return customClient.post("/listings/paypal-capture", { listingId });
}

/** Uniform Studio "Request quote" submission. */
export async function submitUniformQuote(payload) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return { id: "local-preview" };
  }
  return customClient.post("/uniform-quotes", payload);
}

/** Send the customer-visible printable Uniform Studio quote to Connect767 Support. */
export async function emailUniformQuoteCopy(payload) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    return { sent: true, recipient: "support@connect767.com", demo: true };
  }
  return customClient.post("/uniform-quotes/email-copy", payload);
}

function requireFeeFreeUniformTotals(totals) {
  // An older CMS can still add the retired fee during a staggered deployment.
  if (Number(totals?.designerFee) > 0) {
    throw new Error("Uniform checkout pricing is being updated. Please try again shortly.");
  }
  return totals;
}

/** Uniform Studio checkout totals, calculated by WooCommerce for the delivery address. */
export async function quoteUniformCheckout(order, email, shipping) {
  if (!isLiveApi) {
    const designs = Array.isArray(order?.designs) && order.designs.length ? order.designs : [order];
    const subtotal = designs.reduce((total, design) => total + Math.max(0, Number(design?.grandTotal) || 0), 0);
    const shippingUnits = designs.reduce((total, design) => {
      const rosterUnits = (design?.roster || []).reduce((sum, entry) => sum + Math.max(0, Number(entry?.quantity) || 0), 0);
      const extraUnits = (design?.extraTeamShirts || []).reduce((sum, entry) => sum + Math.max(0, Number(entry?.quantity) || 0), 0);
      const supporterUnits = design?.fanJerseyAdded
        ? (design?.supporterJerseys || []).reduce((sum, entry) => sum + Math.max(0, Number(entry?.quantity) || 0), 0)
        : 0;
      return total + rosterUnits + extraUnits + supporterUnits;
    }, 0);
    const rate = uniformShippingRate(shipping?.country, shippingUnits, shipping?.fulfillmentMethod);
    if (!rate) throw new Error("Custom Uniform Studio shipping is available only in North America and the Caribbean.");
    return {
      subtotal,
      tax: 0,
      shipping: rate.amount,
      shippingLabel: rate.label,
      shippingZone: rate.zone,
      total: subtotal + rate.amount,
      currency: "USD",
      demo: true,
    };
  }
  return requireFeeFreeUniformTotals(
    await customClient.post("/uniform-checkout/quote", { order, email, shipping }),
  );
}

export async function createUniformPaymentIntent(order, email, shipping) {
  if (!isLiveApi) throw new Error("Payment requires the live WooCommerce backend.");
  return requireFeeFreeUniformTotals(
    await customClient.post("/uniform-checkout/intent", { order, email, shipping }),
  );
}

export async function confirmUniformPayment(orderId, accessToken) {
  return customClient.post("/uniform-checkout/confirm", { orderId, accessToken });
}

export async function createUniformPaypalOrder(order, email, shipping) {
  if (!isLiveApi) throw new Error("Payment requires the live WooCommerce backend.");
  return requireFeeFreeUniformTotals(
    await customClient.post("/uniform-checkout/paypal/order", { order, email, shipping }),
  );
}

export async function captureUniformPaypalOrder(orderId, accessToken) {
  return customClient.post("/uniform-checkout/paypal/capture", { orderId, accessToken });
}

export async function createUniformLocalDominicaOrder(order, email, shipping) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 450));
    return { orderId: "local-preview", status: "on-hold" };
  }
  return requireFeeFreeUniformTotals(
    await customClient.post("/uniform-checkout/local-dominica", { order, email, shipping }),
  );
}

/**
 * The Product Customizer's per-product config — what products exist, what
 * each one costs, its optional 3D model, and (most importantly) its
 * customizable zones, all admin-managed in wp-admin's Product Configurator
 * screen (the `product_type` CPT — see connect767-cms's class-post-types.php
 * and class-meta-fields.php). Falls back to data/customizer.js's fixtures
 * — which mirror the same shape — until a backend is connected, so
 * ProductCustomizerPage never needs to know which source it got.
 */
export async function getProductTypes() {
  if (isLiveApi) {
    const wp = await wpClient.get("/product_type", { per_page: 50, orderby: "menu_order" });
    const mapped = wp.map(mapProductTypeCpt);
    return mapped.length ? mapped : localProductTypes;
  }
  return localProductTypes;
}

/** Shop Product Customizer "Request order" submission. */
export async function submitProductCustomOrder(payload) {
  if (!isLiveApi) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return { id: "local-preview" };
  }
  return customClient.post("/product-quotes", payload);
}
