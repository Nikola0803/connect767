import { escapeHtml } from "../src/lib/listingSocialMetadata.js";
import { shopReviewPage, shopReviewSchema } from "../src/lib/shopReviews.js";

const schemaScript = /(<script id="connect767-route-schema" type="application\/ld\+json">)(.*?)(<\/script>)/s;
const maxBytes = 128 * 1024;

function publicPage(data) {
  const page = shopReviewPage(data);
  // Only page one from the published product endpoint is eligible. In particular,
  // never rebuild the aggregate from the smaller set of privacy-safe bodies.
  if (!page || data.ratingCount !== page.ratingCount || data.averageRating !== page.averageRating
      || (data.total != null && data.total !== page.ratingCount)
      || (data.totalPages != null && data.totalPages !== Math.ceil(page.ratingCount / 5))
      || data.reviews.length > Math.min(5, page.ratingCount)
      || data.reviews.some(item => !item || (item.status && item.status !== "approved")
        || !Number.isInteger(item.rating) || item.rating < 1 || item.rating > 5
        || (item.date && (typeof item.date !== "string" || !Number.isFinite(Date.parse(item.date)))))) {
    throw new Error("Invalid review page");
  }
  if (page.ratingCount && data.reviews.length === page.ratingCount) {
    const sum = data.reviews.reduce((total, item) => total + item.rating, 0);
    if (Math.round(sum * 100 / page.ratingCount) / 100 !== page.averageRating) throw new Error("Invalid average");
  }
  return page;
}

function reviewHtml(page) {
  const entries = page.reviews.map(({ author, rating, text, verified }) =>
    `<article><h3>${escapeHtml(author)}</h3>${verified === true ? "<span>Verified purchase</span>" : ""}` +
    `<p>${rating} out of 5</p><p>${escapeHtml(text)}</p></article>`
  ).join("");
  return `<section data-shop-reviews><h2>Customer reviews</h2><p>${page.averageRating} out of 5 · ${page.ratingCount} ${page.ratingCount === 1 ? "rating" : "ratings"}</p>${entries}</section>`;
}

export function renderShopProduct(html, slug, data) {
  const page = publicPage(data);
  if (!page.ratingCount || !html.includes("<!--shop-reviews-->")) return html;
  const match = html.match(schemaScript);
  const schema = JSON.parse(match[2]);
  const product = schema["@graph"].find(node => node["@type"] === "Product"
    && node.url === "https://connect767.com/shop/" + slug);
  if (!product) throw new Error("Product template mismatch");
  delete product.review;
  delete product.aggregateRating;
  Object.assign(product, shopReviewSchema(page));
  const json = JSON.stringify(schema).replaceAll("<", "\\u003c");
  return html.replace(schemaScript, () => match[1] + json + match[3])
    .replace("<!--shop-reviews-->", () => reviewHtml(page));
}

async function readJson(response) {
  if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")
      || Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw new Error("Invalid review response");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Review response too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const missing = '<!doctype html><meta name="robots" content="noindex"><title>Product not found</title>' +
  '<main><h1>Product not found</h1><a href="/shop">Browse the shop</a></main>';

// Keep only the immutable templates in memory. Every request starts from a
// clean copy, even when two requests for the same item finish out of order.
export function shopProductHandler(templates, { request = fetch, timeoutMs = 1800 } = {}) {
  return async (req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("CDN-Cache-Control", "no-store");
    res.setHeader("Vercel-CDN-Cache-Control", "no-store");
    const send = (status, body) => {
      res.statusCode = status;
      if (status !== 200) res.setHeader("X-Robots-Tag", "noindex");
      res.end(req.method === "HEAD" ? undefined : body);
    };
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return send(405, "");
    }

    const url = new URL(req.url, "https://connect767.com");
    const pathSlug = /^\/shop\/([a-z0-9-]+)\/?$/.exec(url.pathname)?.[1];
    const params = url.searchParams.getAll("productSlug");
    const slug = pathSlug ?? (url.pathname === "/api/shop-product" && params.length === 1 ? params[0] : "");
    if (!slug || !Object.hasOwn(templates, slug)) return send(404, missing);
    const { id, html } = templates[slug];
    if (!Number.isSafeInteger(id) || id < 1) return send(404, missing);

    const start = performance.now();
    const signal = AbortSignal.timeout(timeoutMs);
    let status;
    let body;
    try {
      const response = await request(`https://admin.connect767.com/wp-json/connect767/v1/shop/products/${id}/reviews?page=1`, {
        method: "GET", headers: { Accept: "application/json" }, cache: "no-store", credentials: "omit",
        redirect: "error", signal,
      });
      status = response.status;
      if (status !== 200 && status !== 404) {
        await response.body?.cancel();
        throw new Error("Review service unavailable");
      }
      const data = await readJson(response);
      signal.throwIfAborted();
      if (status === 404) {
        if (data.code === "c767_shop_product_missing") return send(404, missing);
        throw new Error("Review route unavailable");
      }
      body = renderShopProduct(html, slug, data);
    } catch {
      // No error text, response payload, caller parameters or credentials in logs.
      console.warn("shop_reviews_unavailable", { id, status, timeout: signal.aborted, ms: Math.round(performance.now() - start) });
    }
    const duration = Math.round(performance.now() - start);
    res.setHeader("Server-Timing", `shop-reviews;dur=${duration}${body ? "" : ';desc="unavailable"'}`);
    return send(200, body ?? html);
  };
}
