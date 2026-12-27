import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shopReturnPolicy } from "../src/data/shopReturnPolicy.js";
import { uniformShippingPolicy } from "../src/data/uniformShippingPolicy.js";
import { uniformShippingRate } from "../src/lib/uniformShipping.js";
import { escapeHtml } from "../src/lib/listingSocialMetadata.js";
import { renderShopProduct } from "../shared/shopProductPage.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const shopDirectory = path.join(dist, "shop");
const publicPages = JSON.parse(await fs.readFile(path.join(root, "src", "data", "seo-pages.json"), "utf8"));
const schemaPattern = /<script id="connect767-route-schema" type="application\/ld\+json">(.*?)<\/script>/s;

function schemaGraph(html, file) {
  const match = html.match(schemaPattern);
  if (!match) throw new Error(`Missing structured data in ${file}`);
  return JSON.parse(match[1])["@graph"] || [];
}

function checkBreadcrumb(html, file) {
  const breadcrumb = schemaGraph(html, file).find((node) => node["@type"] === "BreadcrumbList");
  const entries = breadcrumb?.itemListElement;
  if (!Array.isArray(entries) || entries.length < 2) throw new Error(`Missing breadcrumb trail in ${file}`);
  for (const [index, entry] of entries.entries()) {
    const name = entry?.name?.trim() || entry?.item?.name?.trim();
    if (!name) throw new Error(`Missing breadcrumb name at position ${index + 1} in ${file}`);
  }
}

const breadcrumbRoutes = Object.keys(publicPages).filter((route) => route !== "/");
for (const route of breadcrumbRoutes) {
  const file = path.join(dist, route.slice(1), "index.html");
  checkBreadcrumb(await fs.readFile(file, "utf8"), file);
}
console.log(`Validated breadcrumb names for ${breadcrumbRoutes.length} generated public pages.`);

const helpFile = path.join(dist, "help", "index.html");
const helpHtml = await fs.readFile(helpFile, "utf8");
const merchant = schemaGraph(helpHtml, helpFile).find((node) => node["@type"] === "Organization");
const returnPolicy = merchant?.hasMerchantReturnPolicy;
if (returnPolicy?.["@type"] !== "MerchantReturnPolicy"
    || !returnPolicy.merchantReturnLink?.endsWith(`/help#${shopReturnPolicy.anchor}`)
    || returnPolicy["@id"] !== returnPolicy.merchantReturnLink
    || !helpHtml.includes(`id="${shopReturnPolicy.anchor}"`)) {
  throw new Error("The Help Center must publish a linked merchant return policy.");
}

const shippingPolicy = merchant?.department?.hasShippingService;
if (shippingPolicy?.["@type"] !== "ShippingService"
    || !shippingPolicy["@id"]?.endsWith(`/help#${uniformShippingPolicy.anchor}`)
    || !Array.isArray(shippingPolicy.shippingConditions)
    || shippingPolicy.shippingConditions.length === 0
    || !helpHtml.includes(`id="${uniformShippingPolicy.anchor}"`)) {
  throw new Error("The Help Center must publish a linked uniform shipping policy.");
}
for (const { shippingRate, shippingDestination, numItems } of shippingPolicy.shippingConditions) {
  for (const { addressCountry } of shippingDestination) {
    for (const quantity of [numItems.minValue, numItems.maxValue ?? numItems.minValue + 1]) {
      if (shippingRate.currency !== "USD"
          || shippingRate.value !== uniformShippingRate(addressCountry, quantity, "shipping", "ready-made")?.amount) {
        throw new Error(`Uniform shipping policy does not match checkout for ${addressCountry}, ${quantity} units.`);
      }
    }
  }
}

const templates = JSON.parse(await fs.readFile(path.join(root, "src/generated/shop-products.json"), "utf8"));
let checked = 0;
const sampleBuild = path.resolve(process.env.C767_SEO_CONTENT_FIXTURE || "") === path.join(root, "scripts/fixtures/seo-build-content.json");
const samples = new Set(sampleBuild ? ["sample-shirt", "sample-unrated"] : []);

const fixtures = sampleBuild ? JSON.parse(await fs.readFile(process.env.C767_SEO_CONTENT_FIXTURE, "utf8")).products : [];
for (const [slug, { id, html: base }] of Object.entries(templates)) {
  const file = path.join(shopDirectory, slug, "index.html");
  if (await fs.stat(file).catch(() => null)) throw new Error(`Static file bypasses product handler: ${file}`);
  const original = schemaGraph(base, file).find(node => node["@type"] === "Product");
  if (!original) continue;
  if ("review" in original || "aggregateRating" in original || base.includes("data-shop-reviews")
      || !base.includes("<!--shop-reviews-->") || !Number.isSafeInteger(id) || id < 1) {
    throw new Error(`Invalid review-free template for ${slug}`);
  }
  const data = fixtures.find(item => item.id === id)?.review_data;
  const html = data ? renderShopProduct(base, slug, data) : base;
  const product = schemaGraph(html, file).find(node => node["@type"] === "Product");
  const missing = [
    !product.name && "name",
    !product.image?.length && "image",
    !product.offers?.url && "offers.url",
    !product.offers?.price && "offers.price",
    product.offers?.priceCurrency !== "USD" && "offers.priceCurrency",
    !product.offers?.availability && "offers.availability",
  ].filter(Boolean);
  if (missing.length) throw new Error(`Invalid Product schema in ${file}: missing ${missing.join(", ")}`);
  const linkedPolicy = product.offers.hasMerchantReturnPolicy;
  const finalSale = linkedPolicy?.["@type"] === "MerchantReturnPolicy"
    && linkedPolicy.returnPolicyCategory === "https://schema.org/MerchantReturnNotPermitted"
    && linkedPolicy.applicableCountry?.length > 0;
  if (linkedPolicy && linkedPolicy["@id"] !== returnPolicy["@id"] && !finalSale) {
    throw new Error(`Product schema in ${file} references an unknown shop return policy.`);
  }
  const shipping = product.offers.shippingDetails;
  if (shipping && (shipping["@type"] !== "OfferShippingDetails"
      || shipping.hasShippingService?.["@id"] !== shippingPolicy["@id"])) {
    throw new Error(`Product schema in ${file} references an unknown uniform shipping policy.`);
  }
  const { aggregateRating: score, review } = product;
  if (score && (score["@type"] !== "AggregateRating" || !Number.isInteger(score.ratingCount)
      || score.ratingCount < 1 || !(score.ratingValue >= 1 && score.ratingValue <= 5)
      || !html.includes(`<p>${score.ratingValue} out of 5 · ${score.ratingCount} rating`))) {
    throw new Error(`Invalid or invisible aggregate rating in ${file}`);
  }
  if (review && (!score || !Array.isArray(review) || !review.length || review.length > score.ratingCount ||
      review.some((item) => item["@type"] !== "Review" || !item.author?.name || !item.reviewBody
        || !(item.reviewRating?.ratingValue >= 1 && item.reviewRating.ratingValue <= 5)
        || !html.includes(`<h3>${escapeHtml(item.author.name)}</h3>`)
        || !html.includes(`<p>${escapeHtml(item.reviewBody)}</p>`)))) {
    throw new Error(`Invalid or invisible product reviews in ${file}`);
  }
  if (Boolean(score) !== html.includes("data-shop-reviews")
      || (review?.length ?? 0) !== (html.match(/<article><h3>/g) ?? []).length) {
    throw new Error(`Review markup and visible reviews differ for ${slug}`);
  }
  if (samples.delete(slug)) {
    const rated = slug === "sample-shirt";
    if (rated ? score?.ratingCount !== 2 || score.ratingValue !== 4.5 || review?.length !== 2 : score || review) {
      throw new Error(`Unexpected review data in ${file}`);
    }
  }
  checked += 1;
}

if (samples.size) throw new Error(`Missing test product pages: ${[...samples].join(", ")}`);
if (!checked) throw new Error("No generated Product schema pages were found to validate.");
console.log(`Validated structured Product data for ${checked} generated shop pages.`);
