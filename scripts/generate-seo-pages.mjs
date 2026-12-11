import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const pages = JSON.parse(await fs.readFile(path.join(root, "src/data/seo-pages.json"), "utf8"));
const homeHtml = await fs.readFile(path.join(dist, "index.html"), "utf8");
const siteUrl = "https://connect767.com";
const cmsUrl = "https://admin.connect767.com";
const fixturePath = process.env.C767_SEO_CONTENT_FIXTURE;
const maxFetchAttempts = 3;
const retryableFetchStatuses = new Set([408, 429, 500, 502, 503, 504]);
const retryableFetchErrors = new Set([
  "TimeoutError", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
]);
const privateRoutes = [
  "/auth/login", "/auth/register", "/auth/forgot-password", "/auth/reset-password",
  "/checkout", "/checkout/thank-you", "/dashboard", "/my-bookings", "/messages", "/saved",
  "/shop/customize", "/design-studio",
];
const primaryNavigation = [
  ["Directory", "/listings"],
  ["Shop", "/shop"],
  ["Community Feed", "/community"],
  ["Custom Uniforms", "/uniforms"],
  ["Blog", "/blog"],
];

function escapeHtml(value = "") {
  return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function plainText(value = "") {
  return String(value)
    .replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&#8217;|&rsquo;/gi, "’").replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/gi, '"')
    .replace(/\s+/g, " ").trim();
}

function description(value, fallback) {
  const text = plainText(value);
  if (!text) return fallback;
  return text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text;
}

function bodyText(value, fallback) {
  const text = plainText(value);
  if (!text) return fallback;
  return text.length > 700 ? `${text.slice(0, 697).trimEnd()}…` : text;
}

function validSlug(value) {
  return typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

async function fetchJson(url) {
  for (let attempt = 1; ; attempt++) {
    let failure;
    let retryable;
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "Connect767-SEO-Build/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) return await response.json();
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

async function loadPublicContent() {
  if (fixturePath) {
    return JSON.parse(await fs.readFile(path.resolve(root, fixturePath), "utf8"));
  }

  const [listings, posts, products] = await Promise.all([
    fetchJson(`${cmsUrl}/wp-json/wp/v2/listing?per_page=100&_fields=slug,modified,title,excerpt,content,acf`),
    fetchJson(`${cmsUrl}/wp-json/wp/v2/posts?per_page=100&_fields=slug,modified,title,excerpt,content`),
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
  const heading = escapeHtml(meta.heading || meta.label || meta.title);
  const text = escapeHtml(meta.bodyText || meta.description);
  return (
    `<main data-seo-fallback="true" style="max-width:72rem;margin:0 auto;padding:3rem 1.25rem;font-family:system-ui,sans-serif">` +
      `<article><p>Connect767</p><h1>${heading}</h1><p>${text}</p>` +
      `<p><a href="${link.href}">${link.label}</a></p></article>` +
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
  const socialImage = escapeHtml(meta.image || `${siteUrl}/connect767-favicon.png`);
  const socialImageAlt = escapeHtml(meta.imageAlt || (meta.schemaType === "Product" ? meta.label : "Connect767 C logo"));
  const socialImageDimensions = meta.imageWidth && meta.imageHeight
    ? `    <meta property="og:image:width" content="${escapeHtml(meta.imageWidth)}" />\n` +
      `    <meta property="og:image:height" content="${escapeHtml(meta.imageHeight)}" />\n`
    : "";
  const rendered = html
    .replace(/<title>.*?<\/title>/, `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/>/, `<meta name="description" content="${metaDescription}" />`)
    .replace("</head>",
      `    <meta name="robots" content="${robots}" />\n` +
      `    <link rel="canonical" href="${canonical}" />\n` +
      `    <meta property="og:title" content="${title}" />\n` +
      `    <meta property="og:description" content="${metaDescription}" />\n` +
      `    <meta property="og:url" content="${canonical}" />\n` +
      `    <meta property="og:type" content="${meta.schemaType === "Article" ? "article" : meta.schemaType === "Product" ? "product" : "website"}" />\n` +
      `    <meta property="og:site_name" content="Connect767" />\n` +
      `    <meta property="og:image" content="${socialImage}" />\n` +
      socialImageDimensions +
      `    <meta property="og:image:alt" content="${socialImageAlt}" />\n` +
      `    <meta name="twitter:card" content="${meta.schemaType === "Product" ? "summary_large_image" : "summary"}" />\n` +
      `    <meta name="twitter:title" content="${title}" />\n` +
      `    <meta name="twitter:description" content="${metaDescription}" />\n` +
      `    <meta name="twitter:image" content="${socialImage}" />\n` +
      `    <script id="connect767-route-schema" type="application/ld+json">${structuredData(route, meta, canonical)}</script>\n` +
      "  </head>");

  // Vite's application shell has an empty root element. Giving every generated
  // route a small, visible, route-specific fallback lets crawlers understand
  // the page before React and the CMS request finish. React replaces this
  // fallback with the full interactive page as soon as the app starts.
  return rendered.replace(
    /<div id="root"><\/div>/,
    `<div id="root">${crawlableFallback(route, meta)}</div>`,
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
const publicEntries = Object.entries(pages).map(([route, meta]) => ({ route, meta }));

for (const listing of listings) {
  if (!validSlug(listing.slug)) continue;
  const name = plainText(listing.title?.rendered) || "Directory Profile";
  const listingCopy = listing.acf?.description || listing.content?.rendered || listing.excerpt?.rendered;
  const fallbackDescription = `View ${name} in Connect767’s Dominican online directory.`;
  const excerpt = description(listingCopy, fallbackDescription);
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
      title: `${name} | Connect767 Directory`, description: excerpt, label: name, heading: name,
      bodyText: bodyText(listingDetails, fallbackDescription),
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
  if (!validSlug(post.slug)) continue;
  const name = plainText(post.title?.rendered) || "Connect767 Article";
  publicEntries.push({
    route: `/blog/${post.slug}`, modified: post.modified,
    meta: {
      title: `${name} | Connect767`,
      description: description(post.excerpt?.rendered, "Read stories and practical guidance from the Connect767 community."),
      label: name, heading: name, schemaType: "Article",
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
