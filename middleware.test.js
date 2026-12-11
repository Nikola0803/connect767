import { afterEach, describe, expect, it, vi } from "vitest";
import middleware from "./middleware";

const FACEBOOK = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
const WHATSAPP = "WhatsApp/2.22.20.72 A";
const PATH = "/listings/deejay-pro";
const CANONICAL = "https://connect767.com" + PATH;
const image = "https://admin.connect767.com/wp-content/uploads/2026/12/deejay-pro.jpg";
const published = {
  id: 27,
  slug: "deejay-pro",
  status: "publish",
  title: { rendered: "DeeJay Pro &amp; Friends" },
  content: { rendered: "<p>Music for weddings and events.</p>", protected: false },
  acf: { booking_meeting_url: "https://example.test/private-room" },
  featured_image: { url: image, width: 1200, height: 630 },
};

function request(path = PATH, { method = "GET", userAgent = FACEBOOK, headers = {} } = {}) {
  return new Request(`https://preview.connect767.test${path}`, {
    method,
    headers: { "User-Agent": userAgent, ...headers },
  });
}

function mockListings(listings) {
  const fetch = vi.fn(async () => Response.json(listings));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("public listing previews for social crawlers", () => {
  it("returns uncached metadata from the exact published CMS listing", async () => {
    const fetch = mockListings([published]);
    const response = await middleware(request(PATH + "?utm_source=social"));
    const body = await response.text();
    const [url, options] = fetch.mock.calls[0];

    expect(url.origin + url.pathname).toBe("https://admin.connect767.com/wp-json/wp/v2/listing");
    expect(url.searchParams.get("slug")).toBe("deejay-pro");
    expect(url.searchParams.get("status")).toBe("publish");
    expect(url.searchParams.get("_fields").split(",")).toEqual(expect.arrayContaining(["id", "featured_image"]));
    expect(options).toMatchObject({
      headers: { Accept: "application/json" },
      redirect: "error",
      cache: "no-store",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("vary")).toContain("User-Agent");
    expect(body).toContain(`<link rel="canonical" href="${CANONICAL}">`);
    expect(body).toContain('property="og:title" content="DeeJay Pro &amp; Friends | Connect767 Directory"');
    expect(body).toContain(`property="og:image" content="${image}"`);
    expect(body).toContain('property="og:image:width" content="1200"');
    expect(body).toContain('name="twitter:card" content="summary_large_image"');
    expect(body).not.toContain("private-room");
    expect(body).not.toContain("utm_source");
  });

  it("supports HEAD without a response body", async () => {
    mockListings([published]);
    const response = await middleware(request(PATH, { method: "HEAD", userAgent: "LinkedInBot/1.0" }));
    expect(response.status).toBe(200);
    expect(response.body).toBeNull();
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });

  it("serves listing metadata to a WhatsApp share link without decorating the canonical URL", async () => {
    mockListings([published]);
    const response = await middleware(request(`${PATH}?share=whatsapp`, { userAgent: WHATSAPP }));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('property="og:title" content="DeeJay Pro &amp; Friends | Connect767 Directory"');
    expect(body).toContain(`property="og:image" content="${image}"`);
    expect(body).toContain(`property="og:url" content="${CANONICAL}"`);
    expect(body).not.toContain("share=whatsapp");
  });

  it.each([
    ["WhatsApp with an oversized original", WHATSAPP, 1_200_000, "-1200x618", 1200, 618],
    ["Facebook with the same oversized original", FACEBOOK, 1_200_000, "", 2400, 1260],
    ["WhatsApp with an original under the limit", WHATSAPP, 599_999, "", 2400, 1260],
  ])("serves the expected cover to %s", async (_label, userAgent, originalBytes, imageSuffix, width, height) => {
    const resizedUrl = (suffix) => image.replace(".jpg", `${suffix}.jpg`);
    const fetch = mockListings([{
      ...published,
      featured_image: { url: image, width: 2400, height: 1260 },
      _embedded: {
        "wp:featuredmedia": [{
          source_url: image,
          media_details: {
            filesize: originalBytes,
            sizes: {
              medium: { source_url: resizedUrl("-800x420"), width: 800, height: 420, filesize: 180_000 },
              large: { source_url: resizedUrl("-1200x618"), width: 1200, height: 618, filesize: 599_999 },
              cropped: { source_url: resizedUrl("-1600x810"), width: 1600, height: 810, filesize: 450_000 },
              atLimit: { source_url: resizedUrl("-1920x1008"), width: 1920, height: 1008, filesize: 600_000 },
            },
          },
        }],
      },
    }]);

    const response = await middleware(request(`${PATH}?share=whatsapp`, { userAgent }));
    const body = await response.text();
    const [url] = fetch.mock.calls[0];

    expect(response.status).toBe(200);
    expect(body).toContain(`property="og:image" content="${resizedUrl(imageSuffix)}"`);
    expect(body).toContain(`property="og:image:width" content="${width}"`);
    expect(body).toContain(`property="og:image:height" content="${height}"`);
    expect(body).toContain(`property="og:url" content="${CANONICAL}"`);
    if (userAgent === WHATSAPP) {
      expect(url.searchParams.get("_embed")).toBe("wp:featuredmedia");
      expect(url.searchParams.get("_fields").split(",")).toEqual(expect.arrayContaining(["_links", "_embedded"]));
    } else {
      expect(url.searchParams.has("_embed")).toBe(false);
    }
  });

  it.each([
    ["Bluesky", "Mozilla/5.0 (compatible; Bluesky Cardyb/1.1; +mailto:support@bsky.app)"],
    ["Reddit", "Mozilla/5.0 (compatible; redditbot/1.0; +http://www.reddit.com/feedback)"],
    ["Telegram", "TelegramBot (like TwitterBot)"],
    ["Pinterest", "Pinterestbot/1.0"],
    ["X", "Twitterbot/1.0"],
  ])("serves current covers to %s without depending on a static listing page", async (_name, userAgent) => {
    mockListings([published]);
    const response = await middleware(request(PATH, { userAgent }));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(`property="og:image" content="${image}"`);
  });

  it.each([
    ["regular visitors", PATH, { userAgent: "Mozilla/5.0" }],
    ["authenticated requests", PATH, { headers: { Authorization: "Bearer fixture" } }],
    ["requests with cookies", PATH, { headers: { Cookie: "session=fixture" } }],
    ["non-read methods", PATH, { method: "POST" }],
    ["listing submission", "/listings/submit", {}],
    ["new listing", "/listings/new", {}],
    ["listing edits", PATH + "/edit", {}],
    ["listing storefronts", PATH + "/shop", {}],
  ])("keeps the normal route for %s", async (_label, path, options) => {
    const fetch = mockListings([published]);
    const response = await middleware(request(path, options));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", []],
    ["not published", [{ ...published, status: "draft" }]],
    ["password protected", [{ ...published, content: { protected: true } }]],
    ["mismatched slug", [{ ...published, slug: "another-listing" }]],
  ])("returns a real 404 when the listing is %s", async (_label, listings) => {
    mockListings(listings);
    const response = await middleware(request());
    expect(response.status).toBe(404);
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(await response.text()).not.toContain('property="og:image"');
  });

  it("continues serving the ordinary route if WordPress is temporarily unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
    const response = await middleware(request());
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("aborts a slow lookup and continues through ordinary routing", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    })));
    const pending = middleware(request());
    await vi.advanceTimersByTimeAsync(2500);
    expect((await pending).headers.get("x-middleware-next")).toBe("1");
  });
});
