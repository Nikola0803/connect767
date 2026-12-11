import { next } from "@vercel/functions";
import {
  LISTING_SOCIAL_FIELDS,
  escapeHtml,
  listingShareMetadata,
  renderSocialMeta,
} from "./src/lib/listingSocialMetadata.js";

const SITE_ORIGIN = "https://connect767.com";
const CMS_LISTINGS = "https://admin.connect767.com/wp-json/wp/v2/listing";
const CMS_TIMEOUT_MS = 2500;
const LISTING_PATH = /^\/listings\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const SOCIAL_CRAWLER = /(?:^|[\s;(])(?:facebookexternalhit|facebot|twitterbot|linkedinbot|bluesky cardyb|redditbot|slackbot(?:-linkexpanding)?|discordbot|whatsapp|telegrambot|skypeuripreview|pinterestbot)(?=[\/\s;)]|$)/i;

export const config = {
  runtime: "nodejs",
  matcher: "/listings/:slug",
};

function htmlResponse(request: Request, status: number, markup: string) {
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    Vary: "User-Agent, Authorization, Cookie",
  });
  if (status === 404) headers.set("X-Robots-Tag", "noindex");
  return new Response(request.method === "HEAD" ? null : markup, { status, headers });
}

export default async function middleware(request: Request) {
  const userAgent = request.headers.get("user-agent") ?? "";
  if ((request.method !== "GET" && request.method !== "HEAD") ||
      request.headers.has("authorization") ||
      request.headers.has("cookie") ||
      !SOCIAL_CRAWLER.test(userAgent)) {
    return next();
  }

  const route = new URL(request.url).pathname;
  const slug = LISTING_PATH.exec(route)?.[1];
  if (!slug || slug === "submit" || slug === "new") return next();

  const endpoint = new URL(CMS_LISTINGS);
  const forWhatsApp = /(?:^|[\s;(])whatsapp(?=[/\s;)]|$)/i.test(userAgent);
  endpoint.search = new URLSearchParams({
    slug,
    status: "publish",
    per_page: "1",
    _fields: forWhatsApp ? `${LISTING_SOCIAL_FIELDS},_links,_embedded` : LISTING_SOCIAL_FIELDS,
    ...(forWhatsApp && { _embed: "wp:featuredmedia" }),
  }).toString();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CMS_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) return next();

    const listings: unknown = await response.json();
    if (!Array.isArray(listings)) return next();
    const listing = listings.find((entry) => entry?.slug === slug &&
      entry.status === "publish" && !entry.content?.protected && !entry.excerpt?.protected);
    if (!listing) {
      return htmlResponse(request, 404, `<!doctype html><html lang="en"><head>
  <meta charset="utf-8"><title>Listing not found | Connect767</title>
</head><body><main><h1>Listing not found</h1><p><a href="${SITE_ORIGIN}/listings">Browse the directory</a></p></main></body></html>`);
    }

    const meta = listingShareMetadata(listing, { forWhatsApp });
    const canonical = `${SITE_ORIGIN}${route}`;
    return htmlResponse(request, 200, `<!doctype html><html lang="en"><head>
  <meta charset="utf-8">
  <title>${escapeHtml(meta.title)}</title>
  <meta name="description" content="${escapeHtml(meta.description)}">
  <link rel="canonical" href="${canonical}">
${renderSocialMeta(meta, canonical)}
</head><body><main><h1>${escapeHtml(meta.label)}</h1>
  <p>${escapeHtml(meta.description)}</p>
  <p><a href="${canonical}">View listing on Connect767</a></p>
</main></body></html>`);
  } catch {
    return next();
  } finally {
    clearTimeout(timeout);
  }
}
