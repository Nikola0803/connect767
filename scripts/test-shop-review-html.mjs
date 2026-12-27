// Run after a fixture build. Only the upstream transport is synthetic. The
// deployed function reads its real bundle and serves the same URL throughout.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const templates = JSON.parse(readFileSync("src/generated/shop-products.json", "utf8"));
const base = templates["sample-shirt"].html;
const route = "/shop/sample-shirt";
const empty = { ratingCount: 0, averageRating: 0, reviews: [] };
const first = { id: 10, author: "First Reviewer", text: "Original marker", rating: 5, verified: true };
const edited = { ...first, author: "Updated Reviewer", text: "Edited marker" };
const rerated = { ...edited, rating: 3 };
const rated = item => ({ ratingCount: 1, averageRating: item.rating, reviews: [item] });

function parse(html) {
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.querySelectorAll("#connect767-route-schema").length, 1);
  const graph = JSON.parse(doc.querySelector("#connect767-route-schema").textContent)["@graph"];
  const products = graph.filter(node => node["@type"] === "Product");
  assert.equal(products.length, 1);
  const { aggregateRating, review, ...rest } = products[0];
  const section = doc.querySelector("[data-shop-reviews]");
  const rows = [...doc.querySelectorAll("[data-shop-reviews] article")];
  assert.equal(Boolean(section), Boolean(aggregateRating));
  assert.equal(rows.length, review?.length ?? 0);
  if (section) {
    const { ratingValue, ratingCount } = aggregateRating;
    assert.equal(section.querySelector("p").textContent,
      `${ratingValue} out of 5 · ${ratingCount} ${ratingCount === 1 ? "rating" : "ratings"}`);
    for (const [i, row] of rows.entries()) {
      assert.equal(row.querySelector("h3").textContent, review[i].author.name);
      assert.equal(row.querySelector("p").textContent, review[i].reviewRating.ratingValue + " out of 5");
      assert.equal(row.querySelector("p:last-child").textContent, review[i].reviewBody);
    }
  }
  return { aggregateRating, review, rest };
}

test("one build follows moderation in raw HTML without touching offers or checkout", async t => {
  const original = parse(base);
  assert.equal(original.aggregateRating, undefined);
  assert.doesNotMatch(base, /Alex Sample|Soft fabric|Robin Example|print looks sharp/);
  let data = empty;
  let respond = () => Response.json(data);
  const calls = [];
  const http = globalThis.fetch;
  const transport = t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/1004/reviews?page=1")) return Response.json(empty);
    return respond(options);
  });
  const { default: handler } = await import("../api/shop-product.js");
  transport.mock.restore();
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const get = (path = route, options) => http(origin + path, options);
  const headers = { Cookie: "session=private", Authorization: "Bearer private",
    "If-None-Match": '"old"', "If-Modified-Since": "Wed, 01 Jan 2031 00:00:00 GMT" };
  const samples = [];
  async function check(page, expected, path = route, extra = {}) {
    data = page;
    const previous = calls.length;
    const start = performance.now();
    const response = await get(path, { headers: { ...headers, ...extra } });
    const html = await response.text();
    samples.push(performance.now() - start);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("server-timing"), /^shop-reviews;dur=\d+/);
    for (const key of ["cache-control", "cdn-cache-control", "vercel-cdn-cache-control"]) {
      assert.match(response.headers.get(key), /no-store/);
    }
    assert.equal(response.headers.has("set-cookie"), false);
    assert.equal(calls.length, previous + 1);
    const { url, options } = calls.at(-1);
    assert.equal(url, "https://admin.connect767.com/wp-json/connect767/v1/shop/products/1001/reviews?page=1");
    assert.deepEqual(options.headers, { Accept: "application/json" });
    assert.equal(options.method, "GET");
    assert.equal(options.cache, "no-store");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    const { rest, aggregateRating, review } = parse(html);
    assert.deepEqual(rest, original.rest);
    if (!expected.ratingCount) assert.equal(html, base);
    else {
      assert.equal(aggregateRating.ratingCount, expected.ratingCount);
      assert.equal(aggregateRating.ratingValue, expected.averageRating);
      assert.deepEqual((review ?? []).map(item => item.reviewBody), expected.reviews.map(item => item.text));
    }
    return html;
  }

  await t.test("pending, approval, edits, hold, spam, trash, restoration and last deletion", async () => {
    await check(empty, empty);
    await check(rated(first), rated(first));
    const changed = await check(rated(edited), rated(edited));
    assert.doesNotMatch(changed, /Original marker|First Reviewer/);
    await check(rated(rerated), rated(rerated));
    for (const state of ["held", "spam", "trash", "deleted"]) {
      await check(empty, empty);
      if (state !== "deleted") await check(rated(rerated), rated(rerated));
    }
    samples.sort((a, b) => a - b);
    t.diagnostic(`Loopback response median ${samples[Math.floor(samples.length / 2)].toFixed(1)} ms (synthetic CMS)`);
  });

  await t.test("closed submissions, pagination, private bodies, verified flags and safe serialization", async () => {
    const unsafe = { id: 11, rating: 5, author: "A&B", text: "Great </script><script>unsafe()</script> $&",
      email: "private@example.test", orderId: "private-order" };
    const rows = [unsafe, first, { ...first, id: 9, author: "" },
      { ...first, id: 8, text: "Call 767-555-0101" }, { ...first, id: 7, author: "private@example.test" }];
    const page = { reviewsOpen: false, reviews: rows, totalPages: 2, ratingCount: 6, averageRating: 4.5 };
    const html = await check(page, { ...page, reviews: [unsafe, first] });
    assert.doesNotMatch(html, /private-order|private@example|767-555|<script>unsafe/);
    assert.equal(html.match(/Verified purchase/g).length, 1);
    const replacement = { ...edited, id: 6, rating: 2 };
    const next = { ratingCount: 5, averageRating: 4.4, reviews: [...rows.slice(1), replacement] };
    assert.doesNotMatch(await check(next, { ...next, reviews: [first, replacement] }), /unsafe/);
    await check(rated(rows[2]), { ...rated(first), reviews: [] });
    await check(empty, empty);
  });

  await t.test("canonical path, rewritten URL, crawlers, HEAD and isolation", async () => {
    const html = await check(rated(first), rated(first));
    for (const path of [route + "/", route + "?productSlug=sample-unrated", "/api/shop-product?productSlug=sample-shirt"]) {
      assert.equal(await check(data, data, path, { "User-Agent": "Googlebot" }), html);
    }
    const head = await get(route, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.match(head.headers.get("cache-control"), /no-store/);
    assert.equal(await head.text(), "");
    assert.equal(await (await get("/shop/sample-unrated")).text(), templates["sample-unrated"].html);
    const count = calls.length;
    for (const path of ["/shop", "/shop/customize", "/shop/missing", "/shop/constructor",
      "/listings/sample", "/checkout", "/api/shop-product?productSlug=sample-shirt&productSlug=sample-unrated"]) {
      assert.equal((await get(path)).status, 404);
    }
    assert.equal((await get(route, { method: "POST" })).status, 405);
    assert.equal(calls.length, count);
    const config = JSON.parse(readFileSync("vercel.json", "utf8"));
    for (const alias of ["/shop/:slug/index.html", "/shop/:slug/index", "/shop/:slug/"]) {
      assert.equal(config.redirects.find(item => item.source === alias)?.destination, "/shop/:slug");
    }
    assert.equal(config.functions["api/shop-product.js"].includeFiles, "src/generated/shop-products.json");
    assert.ok(config.rewrites.some(rule => rule.destination === "/api/shop-product?productSlug=:slug"));
  });

  await t.test("a slow in-flight response cannot repopulate the template after withdrawal", async () => {
    let release;
    const started = new Promise(resolve => {
      respond = () => new Promise(done => {
        release = () => done(Response.json(rated(first)));
        resolve();
      });
    });
    const old = get();
    await started;
    respond = () => Response.json(empty);
    assert.equal(await (await get()).text(), base);
    release();
    assert.match(await (await old).text(), /Original marker/);
    assert.equal(await (await get()).text(), base);
  });

  await t.test("fail closed on invalid responses and recover without reusing old reviews", async () => {
    for (const failure of [
      () => Response.json({ code: "rest_no_route" }, { status: 404 }),
      () => Response.json({}, { status: 429 }), () => Response.json({}, { status: 503 }),
      () => Response.redirect("https://example.test"),
      () => new Response("{", { headers: { "content-type": "application/json" } }),
      () => Response.json({ ...rated(first), padding: "x".repeat(132000) }),
      () => Response.json(rated({ ...first, status: "pending" })),
      () => Response.json(rated({ ...first, rating: 6 })),
      () => Response.json({ ...rated(first), total: 99 }),
      () => Response.json({ ...rated(first), ratingCount: 0 }),
      ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    ]) {
      respond = failure;
      await check(null, empty);
    }
    respond = () => Response.json({ code: "c767_shop_product_missing" }, { status: 404 });
    const missing = await get(route);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("x-robots-tag"), "noindex");
    assert.doesNotMatch(await missing.text(), /Product"|"offers"|Original marker/);
    respond = () => Response.json(data);
    await check(rated(edited), rated(edited));
  });
});
