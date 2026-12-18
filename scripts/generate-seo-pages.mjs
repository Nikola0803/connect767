import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { heroImage, heroMobileImage, heroMobileMedia } from "../src/data/content.js";
import { uniformStudioContent } from "../src/data/uniformStudioContent.js";
import { DEFAULT_LISTING_SHARE_COVER } from "../src/lib/listingCover.js";
import {
  LISTING_SOCIAL_FIELDS,
  description,
  escapeHtml,
  listingShareMetadata,
  plainText,
  publicShareImageUrl,
  renderSocialMeta,
} from "../src/lib/listingSocialMetadata.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const pages = JSON.parse(await fs.readFile(path.join(root, "src/data/seo-pages.json"), "utf8"));
const homeHtml = await fs.readFile(path.join(dist, "index.html"), "utf8");
const siteUrl = "https://connect767.com";
const cmsUrl = "https://admin.connect767.com";
const importedMediaUrl = `${cmsUrl}/wp-content/plugins/connect767-cms/assets/real-listings/`;
const fixturePath = process.env.C767_SEO_CONTENT_FIXTURE;
const maxFetchAttempts = 3;
const retryableFetchStatuses = new Set([408, 429, 500, 502, 503, 504]);
const retryableFetchErrors = new Set([
  "TimeoutError", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
]);

// The generated home document can also serve as the client router fallback.
// Check the actual path so deeper routes never preload the homepage photo.
const homeHeroPreload = `    <script>
      if (location.pathname === "/") {
        const preload = document.createElement("link");
        preload.rel = "preload";
        preload.as = "image";
        preload.fetchPriority = "high";
        preload.href = matchMedia(${JSON.stringify(heroMobileMedia)}).matches ? ${JSON.stringify(heroMobileImage)} : ${JSON.stringify(heroImage)};
        document.head.appendChild(preload);
      }
    </script>\n`;
const privateRoutes = [
  "/auth/login", "/auth/register", "/auth/register/buyer", "/auth/register/member",
  "/auth/forgot-password", "/auth/reset-password",
  "/checkout", "/checkout/thank-you", "/dashboard", "/dashboard/network", "/my-bookings", "/messages", "/saved",
  "/shop/customize", "/design-studio",
];
const primaryNavigation = [
  ["Directory", "/listings"],
  ["Shop", "/shop"],
  ["Community Feed", "/community"],
  ["Custom Uniform Studio", "/uniforms"],
  ["Blog", "/blog"],
];

function bodyText(value, fallback) {
  const text = plainText(value);
  if (!text) return fallback;
  return text.length > 700 ? `${text.slice(0, 697).trimEnd()}…` : text;
}

function validSlug(value) {
  return typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

async function fetchJson(url, { paginated = false } = {}) {
  for (let attempt = 1; ; attempt++) {
    let failure;
    let retryable;
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "Connect767-SEO-Build/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) {
        const data = await response.json();
        return paginated ? { data, totalPages: Number(response.headers.get("X-WP-TotalPages")) || 1 } : data;
      }
      await response.body?.cancel().catch(() => {});
      failure = new Error(`SEO content request failed (${response.status}): ${url}`);
      retryable = retryableFetchStatuses.has(response.status);
    } catch (error) {
      const reason = error.cause?.code || error.name;
      failure = new Error(`SEO content request failed (${reason}): ${url}`, { cause: error });
      retryable = retryableFetchErrors.has(reason);
    }
    if (!retryable || attempt === maxFetchAttempts) throw failure;

    console.warn(`${failure.message}. Retrying (attempt ${attempt + 1}/${maxFetchAttempts}).`);
    await delay(1_000 * attempt);
  }
}

async function loadListings() {
  const fields = `${LISTING_SOCIAL_FIELDS},acf.location_display,acf.location,acf.category_slug,acf.years_experience,acf.tags,acf.sell_products`;
  const url = `${cmsUrl}/wp-json/wp/v2/listing?status=publish&per_page=100&_fields=${fields}`;
  const { data: listings, totalPages } = await fetchJson(url, { paginated: true });
  for (let page = 2; page <= totalPages; page++) {
    listings.push(...await fetchJson(`${url}&page=${page}`));
  }
  return listings;
}

async function loadPublicContent() {
  if (fixturePath) {
    return JSON.parse(await fs.readFile(path.resolve(root, fixturePath), "utf8"));
  }

  const [listings, posts, products] = await Promise.all([
    loadListings(),
    fetchJson(`${cmsUrl}/wp-json/wp/v2/posts?per_page=100&status=publish&_embed=wp:featuredmedia&_fields=id,slug,modified,title,excerpt,content,featured_image,featured_media,acf.fallback_image,meta.fallback_image,_links,_embedded`),
    fetchJson(`${cmsUrl}/wp-json/connect767/v1/shop/products?per_page=100`),
  ]);
  return { listings, posts, products };
}

function fallbackLink(route) {
  if (route.startsWith("/listings/")) return { href: "/listings", label: "Browse the directory" };
  if (route.startsWith("/shop/")) return { href: "/shop", label: "Browse the shop" };
  if (route.startsWith("/blog/")) return { href: "/blog", label: "Read more stories" };
  return { href: "/", label: "Visit Connect767" };
}

function crawlableFallback(route, meta) {
  const link = fallbackLink(route);
  const studio = route === "/uniforms" ? uniformStudioContent : null;
  const heading = escapeHtml(studio?.heading || meta.heading || meta.label || meta.title);
  const text = escapeHtml(studio?.intro || meta.bodyText || meta.description);
  const sections = studio
    ? studio.sections.map(({ heading, text }) => `<section><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(text)}</p></section>`).join("")
    : "";
  const uniformLink = route === "/" ? '<p><a href="/uniforms">Custom team uniforms</a></p>' : "";
  return (
    `<main data-seo-fallback="true" style="max-width:72rem;margin:0 auto;padding:3rem 1.25rem;font-family:system-ui,sans-serif">` +
      `<article><p>Connect767</p><h1>${heading}</h1><p>${text}</p>` +
      sections +
      `<p><a href="${link.href}">${link.label}</a></p>` +
      uniformLink +
      `</article>` +
    `</main>`
  );
}

function structuredData(route, meta, canonical) {
  const graph = [{
    "@type": "WebSite", "@id": `${siteUrl}/#website`, url: `${siteUrl}/`,
    name: "Connect767", description: pages["/"].description,
  }];
  if (route === "/") {
    graph.push({
      "@type": "Organization", "@id": `${siteUrl}/#organization`, name: "Connect767",
      url: `${siteUrl}/`, logo: `${siteUrl}/connect767-favicon.png`,
      description: pages["/"].description, email: "info@connect767.com", telephone: "+1-862-253-2076",
    });
    graph.push(...primaryNavigation.map(([name, path]) => ({
      "@type": "SiteNavigationElement", name, url: `${siteUrl}${path}`,
    })));
  } else {
    const pageNode = {
      "@type": meta.schemaType || "WebPage", "@id": `${canonical}#webpage`, url: canonical,
      name: meta.title, description: meta.description, isPartOf: { "@id": `${siteUrl}/#website` },
    };
    if (meta.schemaType === "Product" && meta.product) {
      pageNode.name = meta.label;
      pageNode.image = meta.product.images;
      pageNode.sku = meta.product.sku;
      pageNode.offers = {
        "@type": "Offer",
        url: canonical,
        priceCurrency: "USD",
        price: meta.product.price,
        availability: `https://schema.org/${meta.product.availability}`,
        itemCondition: "https://schema.org/NewCondition",
        seller: { "@type": "Organization", name: "Connect767", url: `${siteUrl}/` },
      };
    }
    graph.push(pageNode);
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Connect767", item: `${siteUrl}/` },
        { "@type": "ListItem", position: 2, name: plainText(meta.label) || plainText(meta.title), item: canonical },
      ],
    });
  }
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replaceAll("<", "\\u003c");
}

function render(html, route, meta, { index = true } = {}) {
  const canonical = `${siteUrl}${route === "/" ? "/" : route}`;
  const title = escapeHtml(meta.title);
  const metaDescription = escapeHtml(meta.description);
  const robots = index ? "index, follow, max-image-preview:large" : "noindex, nofollow";
  const rendered = html
    .replace(/<meta name="viewport"[^>]*>/, (viewport) =>
      route === "/" ? `${viewport}\n${homeHeroPreload}` : viewport)
    .replace(/<title>.*?<\/title>/, () => `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/>/, () => `<meta name="description" content="${metaDescription}" />`)
    .replace("</head>", () =>
      `    <meta name="robots" content="${robots}" />\n` +
      `    <link rel="canonical" href="${canonical}" />\n` +
      renderSocialMeta(meta, canonical) +
      `    <script id="connect767-route-schema" type="application/ld+json">${structuredData(route, meta, canonical)}</script>\n` +
      "  </head>");

  // Vite's application shell has an empty root element. Giving every generated
  // route a small, visible, route-specific fallback lets crawlers understand
  // the page before React and the CMS request finish. React replaces this
  // fallback with the full interactive page as soon as the app starts.
  return rendered.replace(
    /<div id="root"><\/div>/,
    () => `<div id="root">${crawlableFallback(route, meta)}</div>`,
  );
}

async function writeRoute(route, meta, options) {
  const html = render(homeHtml, route, meta, options);
  if (route === "/") {
    await fs.writeFile(path.join(dist, "index.html"), html);
    return;
  }
  const directory = path.join(dist, route.slice(1));
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, "index.html"), html);
}

function sitemapXml(entries) {
  const body = entries.map(({ route, modified }) => {
    const loc = escapeHtml(`${siteUrl}${route === "/" ? "/" : route}`);
    const lastmod = modified ? `<lastmod>${escapeHtml(modified.slice(0, 10))}</lastmod>` : "";
    return `  <url><loc>${loc}</loc>${lastmod}</url>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

const { listings, posts, products } = await loadPublicContent();
const publicEntries = Object.entries(pages).map(([route, meta]) => ({
  route,
  meta: route === "/listings/submit" ? {
    ...meta,
    image: DEFAULT_LISTING_SHARE_COVER.url,
    imageAlt: "Connect767 directory cover",
    imageWidth: DEFAULT_LISTING_SHARE_COVER.width,
    imageHeight: DEFAULT_LISTING_SHARE_COVER.height,
    largeSocialImage: true,
  } : meta,
}));

for (const listing of listings) {
  if (!validSlug(listing.slug) || listing.content?.protected || listing.excerpt?.protected) continue;
  const shareMetadata = listingShareMetadata(listing);
  const name = shareMetadata.label;
  const listingCopy = listing.acf?.description || listing.meta?.description || listing.content?.rendered || listing.excerpt?.rendered;
  const listingDetails = [
    listingCopy,
    listing.acf?.location_display || listing.acf?.location,
    listing.acf?.category_slug ? `Industry: ${listing.acf.category_slug.replaceAll("-", " ")}.` : "",
    listing.acf?.years_experience ? `${listing.acf.years_experience} years of experience.` : "",
    Array.isArray(listing.acf?.tags) ? listing.acf.tags.join(", ") : "",
  ].filter(Boolean).join(" ");
  publicEntries.push({
    route: `/listings/${listing.slug}`, modified: listing.modified,
    meta: {
      ...shareMetadata,
      heading: name,
      bodyText: bodyText(listingDetails, shareMetadata.description),
    },
  });
  if (listing.acf?.sell_products === true || listing.acf?.sell_products === "1") {
    publicEntries.push({
      route: `/listings/${listing.slug}/shop`, modified: listing.modified,
      meta: {
        title: `${name} Storefront | Connect767`,
        description: `Shop products available from ${name} through the Connect767 marketplace.`,
        label: `${name} Storefront`, heading: `${name} Storefront`,
        bodyText: `Browse products offered by ${name} through the Connect767 marketplace.`,
      },
    });
  }
}

for (const post of posts) {
  if (!validSlug(post.slug) || post.content?.protected || post.excerpt?.protected) continue;
  const name = plainText(post.title?.rendered) || "Connect767 Article";
  const media = post._embedded?.["wp:featuredmedia"]?.[0];
  const large = media?.media_details?.sizes?.large;
  const featured = post.featured_image?.url ? post.featured_image : {
    url: media?.source_url || large?.source_url,
    width: media?.source_url ? media?.media_details?.width : large?.width,
    height: media?.source_url ? media?.media_details?.height : large?.height,
    alt: media?.alt_text,
  };
  const featuredUrl = publicShareImageUrl(featured.url);
  let fallbackUrl = publicShareImageUrl(post.acf?.fallback_image) || publicShareImageUrl(post.meta?.fallback_image);
  if (!featuredUrl && fallbackUrl.startsWith(importedMediaUrl)) {
    // The importer mirrors these bundled photos from the site's public uploads.
    const filename = fallbackUrl.slice(importedMediaUrl.length);
    if (/^[a-z0-9-]+\.(?:jpe?g|png|webp)$/i.test(filename)) {
      const local = await fs.stat(path.join(dist, "uploads", filename)).catch(() => null);
      if (local?.isFile()) fallbackUrl = `${siteUrl}/uploads/${filename}`;
    }
  }
  const image = featuredUrl || fallbackUrl || DEFAULT_LISTING_SHARE_COVER.url;
  const imageDimensions = featuredUrl ? featured : fallbackUrl ? {} : DEFAULT_LISTING_SHARE_COVER;
  publicEntries.push({
    route: `/blog/${post.slug}`, modified: post.modified,
    meta: {
      title: `${name} | Connect767`,
      description: description(post.excerpt?.rendered, "Read stories and practical guidance from the Connect767 community."),
      label: name, heading: name, schemaType: "Article",
      image,
      imageAlt: (featuredUrl && plainText(featured.alt)) || (featuredUrl || fallbackUrl ? name : "Connect767 directory cover"),
      imageWidth: imageDimensions.width,
      imageHeight: imageDimensions.height,
      largeSocialImage: true,
      bodyText: bodyText(post.content?.rendered || post.excerpt?.rendered, "Read this Connect767 story."),
    },
  });
}

for (const product of products) {
  if (!validSlug(product.slug)) continue;
  const name = plainText(product.name) || "Shop Product";
  const productDescription = product.short_description || product.description;
  const productImages = Array.isArray(product.images)
    ? product.images.map((image) => image?.src).filter(Boolean).slice(0, 10)
    : [];
  const primaryImage = Array.isArray(product.images) ? product.images.find((image) => image?.src) : null;
  const availability = product.stock_status === "outofstock"
    ? "OutOfStock"
    : product.stock_status === "onbackorder"
      ? "BackOrder"
      : "InStock";
  const hasRichProductData = Boolean(product.price && productImages.length);
  const productDetails = [
    productDescription,
    Array.isArray(product.categories) && product.categories.length
      ? `Category: ${product.categories.map((category) => category.name).filter(Boolean).join(", ")}.`
      : "",
    product.price ? `Price: $${product.price}.` : "",
  ].filter(Boolean).join(" ");
  publicEntries.push({
    route: `/shop/${product.slug}`, modified: product.date_modified || product.date_created,
    meta: {
      title: `${name} | Connect767 Shop`,
      description: description(productDescription, `Shop ${name} and view available options through the Connect767 Shop.`),
      label: name, heading: name, schemaType: hasRichProductData ? "Product" : "WebPage",
      image: primaryImage?.src || "",
      imageAlt: primaryImage?.alt || name,
      imageWidth: primaryImage?.width || "",
      imageHeight: primaryImage?.height || "",
      product: hasRichProductData ? {
        sku: String(product.id),
        price: String(product.price),
        availability,
        images: productImages,
      } : null,
      bodyText: bodyText(productDetails, `Shop ${name} and view available options through the Connect767 Shop.`),
    },
  });
}

const uniquePublicEntries = [...new Map(publicEntries.map((entry) => [entry.route, entry])).values()];
for (const entry of uniquePublicEntries) await writeRoute(entry.route, entry.meta);

const privateMeta = { title: "Connect767 Account", description: "Private Connect767 account page.", label: "Account" };
for (const route of privateRoutes) await writeRoute(route, privateMeta, { index: false });
for (const listing of listings) {
  if (validSlug(listing.slug)) await writeRoute(`/listings/${listing.slug}/edit`, privateMeta, { index: false });
}

await fs.writeFile(path.join(dist, "sitemap.xml"), sitemapXml(uniquePublicEntries));
const contentSource = fixturePath ? "local sample content" : "live WordPress content";
console.log(`Generated ${uniquePublicEntries.length} indexable HTML entry points, ${privateRoutes.length} private entry points, and a sitemap from ${contentSource}.`);
