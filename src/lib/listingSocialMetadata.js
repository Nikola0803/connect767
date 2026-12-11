import { DEFAULT_LISTING_SHARE_COVER } from "./listingCover.js";

export const LISTING_SOCIAL_FIELDS = "id,slug,status,modified,title,excerpt,content,acf.description,meta.description,featured_image";
const WHATSAPP_IMAGE_MAX_BYTES = 600_000;

export function escapeHtml(value = "") {
  return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function plainText(value = "") {
  return String(value)
    .replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;|&#0*38;/gi, "&")
    .replace(/&#8217;|&rsquo;/gi, "’").replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|&quot;/gi, '"')
    .replace(/\s+/g, " ").trim();
}

export function description(value, fallback) {
  const text = plainText(value);
  if (!text) return fallback;
  return text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text;
}

export function publicShareImageUrl(value, pageUrl = "https://connect767.com") {
  if (!value) return "";
  try {
    const url = new URL(value, pageUrl);
    // Legacy sample articles reference a retired image generation endpoint.
    const retiredImageEndpoint = url.hostname === "readdy.ai" && url.pathname === "/api/search-image";
    return url.protocol === "https:" && !url.username && !url.password && !retiredImageEndpoint ? url.href : "";
  } catch {
    return "";
  }
}

function imageDimension(value) {
  const dimension = Number(value);
  return Number.isSafeInteger(dimension) && dimension > 0 ? dimension : 0;
}

function whatsappCover(cover, media) {
  const width = imageDimension(cover.width);
  const height = imageDimension(cover.height);
  const ratio = width / height;
  if ((width && width < 300) || (height && ratio > 4)) return DEFAULT_LISTING_SHARE_COVER;

  const details = media?.media_details;
  if (publicShareImageUrl(media?.source_url) !== cover.url ||
      !(Number(details?.filesize) >= WHATSAPP_IMAGE_MAX_BYTES)) return cover;

  const candidates = Object.values(details.sizes ?? {})
    .filter((size) => {
      const variantWidth = imageDimension(size?.width);
      const variantHeight = imageDimension(size?.height);
      const variantRatio = variantWidth / variantHeight;
      const bytes = Number(size?.filesize);
      return variantWidth >= 300 && variantHeight > 0 &&
        variantRatio <= 4 && Math.abs(variantRatio / ratio - 1) <= 0.02 &&
        bytes > 0 && bytes < WHATSAPP_IMAGE_MAX_BYTES && publicShareImageUrl(size.source_url);
    })
    .sort((a, b) => Number(b.width) - Number(a.width));
  const best = candidates[0];
  return best
    ? { url: publicShareImageUrl(best.source_url), width: best.width, height: best.height }
    : DEFAULT_LISTING_SHARE_COVER;
}

export function listingShareMetadata(listing, { forWhatsApp = false } = {}) {
  const name = plainText(listing.title?.rendered) || "Directory Profile";
  const listingCopy = [listing.acf?.description, listing.meta?.description, listing.content?.rendered, listing.excerpt?.rendered]
    .find((value) => typeof value === "string" && plainText(value));
  const fallbackDescription = `View ${name} in Connect767’s Dominican online directory.`;
  const coverImage = publicShareImageUrl(listing.featured_image?.url, "https://admin.connect767.com");
  let cover = coverImage ? { ...listing.featured_image, url: coverImage } : DEFAULT_LISTING_SHARE_COVER;
  if (forWhatsApp && coverImage) cover = whatsappCover(cover, listing._embedded?.["wp:featuredmedia"]?.[0]);
  return {
    title: `${name} | Connect767 Directory`,
    label: name,
    description: description(listingCopy, fallbackDescription),
    image: cover.url,
    imageAlt: cover === DEFAULT_LISTING_SHARE_COVER ? "Connect767 directory cover" : `${name} cover photo`,
    imageWidth: imageDimension(cover.width),
    imageHeight: imageDimension(cover.height),
    largeSocialImage: true,
  };
}

export function renderSocialMeta(meta, canonical) {
  const isProduct = meta.schemaType === "Product";
  const image = meta.image || "https://connect767.com/connect767-favicon.png";
  const imageAlt = meta.imageAlt || (isProduct ? meta.label : "Connect767 C logo");
  const openGraph = {
    title: meta.title,
    description: meta.description,
    url: canonical,
    type: meta.schemaType === "Article" ? "article" : isProduct ? "product" : "website",
    site_name: "Connect767",
    image,
    ...(meta.imageWidth && meta.imageHeight && {
      "image:width": meta.imageWidth,
      "image:height": meta.imageHeight,
    }),
    "image:alt": imageAlt,
  };
  const twitter = {
    card: meta.largeSocialImage || isProduct ? "summary_large_image" : "summary",
    title: meta.title,
    description: meta.description,
    image,
    "image:alt": imageAlt,
  };
  return [
    ...Object.entries(openGraph).map(([key, value]) => `    <meta property="og:${key}" content="${escapeHtml(value)}" />`),
    ...Object.entries(twitter).map(([key, value]) => `    <meta name="twitter:${key}" content="${escapeHtml(value)}" />`),
    "",
  ].join("\n");
}
