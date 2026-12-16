export function listingCoverSource(listing) {
  return listing.coverPhoto || listing.image || listing.gallery?.[0]?.src || "";
}

export const DEFAULT_LISTING_COVER_BASE =
  "https://admin.connect767.com/wp-content/uploads/2026/10/Dominican-Talent-C-Logo";

export const DEFAULT_LISTING_COVER = {
  url: `${DEFAULT_LISTING_COVER_BASE}.png`,
  width: 1448,
  height: 1086,
};

// This WordPress rendition keeps the full design and fits WhatsApp's 600 KB image limit.
export const DEFAULT_LISTING_SHARE_COVER = {
  url: `${DEFAULT_LISTING_COVER_BASE}-1024x768.png`,
  width: 1024,
  height: 768,
};
