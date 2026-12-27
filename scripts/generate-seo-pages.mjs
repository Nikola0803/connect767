import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { heroImage, heroMobileImage, heroMobileMedia } from "../src/data/content.js";
import { shopReturnPolicy } from "../src/data/shopReturnPolicy.js";
import { primaryNavigation, seoPages as pages } from "../src/data/siteNavigation.js";
import { uniformShippingPolicy, uniformShippingTierLabel } from "../src/data/uniformShippingPolicy.js";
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
const browserFixture = process.argv.includes("--browser-fixture");
const dist = path.join(root, browserFixture ? "node_modules/.connect767-browser-mock-cms" : "dist");
const homeHtml = await fs.readFile(path.join(dist, "index.html"), "utf8");
const siteUrl = "https://connect767.com";
const cmsUrl = "https://admin.connect767.com";
const organizationId = `${siteUrl}/#organization`;
const returnPolicyUrl = `${siteUrl}/help#${shopReturnPolicy.anchor}`;
const uniformShippingPolicyUrl = `${siteUrl}/help#${uniformShippingPolicy.anchor}`;
const brandedConnect767Apparel = new Set([
  "3d-puff-connect767-t-shirts",
  "classic-connect767-hoodies",
  "classic-connect767-t-shirts",
  "lilac-embossed-connect767-sweater",
]);
const retailMarketCountries = new Map([
  ["both", ["US", "DM"]],
  ["united_states", ["US"]],
  ["dominica", ["DM"]],
]);
const importedMediaUrl = `${cmsUrl}/wp-content/plugins/connect767-cms/assets/real-listings/`;
const fixturePath = browserFixture ? "scripts/fixtures/seo-build-content.json" : process.env.C767_SEO_CONTENT_FIXTURE;
if (fixturePath && process.env.VERCEL_ENV === "production") throw new Error("SEO fixtures are for local tests only.");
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

async function loadProductIdentifiers() {
  // The full Connect767 shop response doesn't include these WooCommerce fields.
  const url = `${cmsUrl}/wp-json/wc/store/v1/products?per_page=100&_fields=id,sku,global_unique_id,brands`;
  const { data: products, totalPages } = await fetchJson(url, { paginated: true });
  for (let page = 2; page <= totalPages; page++) {
    products.push(...await fetchJson(`${url}&page=${page}`));
  }
  return products;
}

async function loadPublicContent() {
  if (fixturePath) {
    return JSON.parse(await fs.readFile(path.resolve(root, fixturePath), "utf8"));
  }

  const [listings, posts, products, productIdentifiers] = await Promise.all([
    loadListings(),
    fetchJson(`${cmsUrl}/wp-json/wp/v2/posts?per_page=100&status=publish&_embed=wp:featuredmedia&_fields=id,slug,modified,title,excerpt,content,featured_image,featured_media,acf.fallback_image,meta.fallback_image,_links,_embedded`),
    fetchJson(`${cmsUrl}/wp-json/connect767/v1/shop/products?per_page=100`),
    loadProductIdentifiers().catch((error) => {
      console.warn(`Product identifiers unavailable. Continuing without them. ${error.message}`);
      return [];
    }),
  ]);
  return { listings, posts, products, productIdentifiers };
}

function validGtin(value) {
  const digits = typeof value === "string" ? value.trim() : "";
  if (!/^(?:\d{8}|\d{12,14})$/.test(digits) || /^0+$/.test(digits)) return undefined;
  const sum = Array.from(digits.slice(0, -1)).reverse().reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1),
    0,
  );
  return (10 - sum % 10) % 10 === Number(digits.at(-1)) ? digits : undefined;
}

function readyMadeShippingService() {
  return {
    "@type": "ShippingService",
    "@id": uniformShippingPolicyUrl,
    name: uniformShippingPolicy.title,
    description: uniformShippingPolicy.body,
    fulfillmentType: "https://schema.org/FulfillmentTypeDelivery",
    shippingConditions: uniformShippingPolicy.regions.flatMap(({ countries, tiers }) => tiers.map((tier) => ({
      "@type": "ShippingConditions",
      shippingDestination: countries.map(([addressCountry]) => ({
        "@type": "DefinedRegion", addressCountry,
      })),
      numItems: { "@type": "QuantitativeValue", minValue: tier.minimum, maxValue: tier.maximum },
      shippingRate: { "@type": "MonetaryAmount", currency: "USD", value: tier.amount },
    }))),
  };
}

function helpPolicySections() {
  const rates = uniformShippingPolicy.regions.map(({ label, countries, tiers }) => (
    `<h3>${escapeHtml(label)}</h3><p>${escapeHtml(countries.map(([, name]) => name).join(", "))}</p>` +
    `<ul>${tiers.map((tier) => `<li>${escapeHtml(uniformShippingTierLabel(tier))}</li>`).join("")}</ul>`
  )).join("");
  return (
    `<section id="${uniformShippingPolicy.anchor}">` +
    `<h2>${escapeHtml(uniformShippingPolicy.title)}</h2><p>${escapeHtml(uniformShippingPolicy.body)}</p>${rates}</section>` +
    `<section id="${shopReturnPolicy.anchor}">` +
    `<h2>${escapeHtml(shopReturnPolicy.title)}</h2><p>${escapeHtml(shopReturnPolicy.body)}</p></section>`
  );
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
  const helpPolicies = route === "/help" ? helpPolicySections() : "";
  const shippingPolicyLink = meta.product?.appliesReadyMadeShippingPolicy
    ? `<p><a href="/help#${uniformShippingPolicy.anchor}">View pre-designed uniform shipping rates</a></p>`
    : "";
  const navigation = route === "/"
    ? `<nav aria-label="Explore"><ul>${primaryNavigation.map(({ href, label }) =>
        `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`).join("")}</ul></nav>`
    : `<p><a href="${link.href}">${link.label}</a></p>`;
  return (
    `<main data-seo-fallback="true" style="max-width:72rem;margin:0 auto;padding:3rem 1.25rem;font-family:system-ui,sans-serif">` +
      `<article><p>Connect767</p><h1>${heading}</h1><p>${text}</p>` +
      sections + helpPolicies + shippingPolicyLink + (meta.product ? "<!--shop-reviews-->" : "") +
      navigation +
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
      "@type": "Organization", "@id": organizationId, name: "Connect767",
      url: `${siteUrl}/`, logo: `${siteUrl}/connect767-favicon.png`,
      description: pages["/"].description, email: "info@connect767.com", telephone: "+1-862-253-2076",
    });
    graph.push(...primaryNavigation.map(({ label, href }) => ({
      "@type": "SiteNavigationElement", name: label, url: `${siteUrl}${href}`,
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
      pageNode.gtin = meta.product.gtin;
      if (meta.product.brand) {
        pageNode.brand = { "@type": "Brand", name: meta.product.brand };
      }
      pageNode.offers = {
        "@type": "Offer",
        url: canonical,
        priceCurrency: "USD",
        price: meta.product.price,
        availability: `https://schema.org/${meta.product.availability}`,
        itemCondition: "https://schema.org/NewCondition",
        seller: { "@type": "Organization", "@id": organizationId, name: "Connect767", url: `${siteUrl}/` },
      };
      pageNode.offers.hasMerchantReturnPolicy = meta.product.returnPolicy;
      if (meta.product.appliesReadyMadeShippingPolicy) {
        pageNode.offers.shippingDetails = {
          "@type": "OfferShippingDetails",
          hasShippingService: { "@id": uniformShippingPolicyUrl },
        };
      }
    }
    if (route === "/help") {
      graph.push({
        "@type": "Organization", "@id": organizationId, name: "Connect767", url: `${siteUrl}/`,
        hasMerchantReturnPolicy: {
          "@type": "MerchantReturnPolicy", "@id": returnPolicyUrl, merchantReturnLink: returnPolicyUrl,
        },
        department: {
          "@type": "OnlineStore", "@id": `${siteUrl}/uniforms#store`,
          name: "Connect767 Custom Uniform Studio", url: `${siteUrl}/uniforms`,
          hasShippingService: readyMadeShippingService(),
        },
      });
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

const { listings, posts, products, productIdentifiers = [] } = await loadPublicContent();
const identifiersById = new Map(productIdentifiers.map((product) => [Number(product.id), product]));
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
  if (!validSlug(product.slug) || product.slug === "customize") continue;
  if (!Number.isSafeInteger(product.id) || product.id < 1) throw new Error("Invalid WooCommerce product ID");
  const identifiers = identifiersById.get(Number(product.id));
  const name = plainText(product.name) || "Shop Product";
  const productDescription = product.short_description || product.description;
  const brands = identifiers?.brands || [];
  const brandedApparel = brandedConnect767Apparel.has(product.slug) && /\bconnect767\b/i.test(name);
  const brand = brands.length === 1 ? plainText(brands[0].name) : "";
  const prohibitsReturns = /\b(?:do|does) not accept returns\b/i.test(
    `${plainText(product.short_description)} ${plainText(product.description)}`,
  );
  const returnCountries = retailMarketCountries.get(product.store_availability);
  let returnPolicy;
  if (product.ready_made === false && !prohibitsReturns) {
    returnPolicy = { "@id": returnPolicyUrl };
  } else if (product.ready_made === false && returnCountries) {
    returnPolicy = {
      "@type": "MerchantReturnPolicy",
      applicableCountry: returnCountries,
      returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
    };
  }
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
    productId: product.id,
    meta: {
      title: `${name} | Connect767 Shop`,
      description: description(productDescription, `Shop ${name} and view available options through the Connect767 Shop.`),
      label: name, heading: name, schemaType: hasRichProductData ? "Product" : "WebPage",
      image: primaryImage?.src || "",
      imageAlt: primaryImage?.alt || name,
      imageWidth: primaryImage?.width || "",
      imageHeight: primaryImage?.height || "",
      product: hasRichProductData ? {
        sku: identifiers?.sku?.trim() || undefined,
        gtin: validGtin(identifiers?.global_unique_id),
        brand: brand || (brands.length === 0 && brandedApparel ? "Connect767" : undefined),
        returnPolicy,
        appliesReadyMadeShippingPolicy: product.ready_made === true && product.needs_shipping === true
          && product.purchasable === true && product.store_availability === "both",
        price: String(product.price),
        availability,
        images: productImages,
      } : null,
      bodyText: bodyText(productDetails, `Shop ${name} and view available options through the Connect767 Shop.`),
    },
  });
}

const uniquePublicEntries = [...new Map(publicEntries.map((entry) => [entry.route, entry])).values()];
// Static files take precedence over Vercel rewrites. Bundle only the review-free
// templates with the product function, never as public /shop/<slug>/index.html.
const templates = Object.create(null);
for (const { route, meta, productId } of uniquePublicEntries) {
  if (productId) {
    templates[route.slice("/shop/".length)] = { id: productId, html: render(homeHtml, route, meta) };
  } else if (!browserFixture) {
    await writeRoute(route, meta);
  }
}
const templateDir = browserFixture ? dist : path.join(root, "src/generated");
await fs.mkdir(templateDir, { recursive: true });
await fs.writeFile(path.join(templateDir, "shop-products.json"), JSON.stringify(templates));
if (browserFixture) process.exit(0);

const privateMeta = { title: "Connect767 Account", description: "Private Connect767 account page.", label: "Account" };
for (const route of privateRoutes) await writeRoute(route, privateMeta, { index: false });
for (const listing of listings) {
  if (validSlug(listing.slug)) await writeRoute(`/listings/${listing.slug}/edit`, privateMeta, { index: false });
}

await fs.writeFile(path.join(dist, "sitemap.xml"), sitemapXml(uniquePublicEntries));
const contentSource = fixturePath ? "local sample content" : "live WordPress content";
console.log(`Generated ${uniquePublicEntries.length} indexable HTML entry points, ${privateRoutes.length} private entry points, and a sitemap from ${contentSource}.`);
