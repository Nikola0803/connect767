const CACHE_PREFIX = "connect767-";
const CACHE_VERSION = "v3";
const SHELL_CACHE = `${CACHE_PREFIX}shell-${CACHE_VERSION}`;
const ASSET_CACHE = `${CACHE_PREFIX}assets-${CACHE_VERSION}`;
const MEDIA_CACHE = `${CACHE_PREFIX}media-${CACHE_VERSION}`;
const SHELL_ASSETS = [
  "/",
  "/manifest.webmanifest",
  "/uploads/connect767-mark.png",
  "/favicon.svg",
];
const MAX_ASSET_ENTRIES = 80;
const MAX_MEDIA_ENTRIES = 48;

async function putBounded(cacheName, request, response, maxEntries) {
  if (!response?.ok || response.type === "opaque") return;
  const cache = await caches.open(cacheName);
  await cache.delete(request);
  await cache.put(request, response);
  const keys = await cache.keys();
  if (keys.length > maxEntries) {
    await Promise.all(keys.slice(0, keys.length - maxEntries).map((key) => cache.delete(key)));
  }
}

async function cacheFirst(request, cacheName, maxEntries) {
  const cached = await caches.match(request, { cacheName });
  if (cached) return cached;
  const response = await fetch(request);
  await putBounded(cacheName, request, response.clone(), maxEntries);
  return response;
}

async function staleWhileRevalidate(request, cacheName, maxEntries) {
  const cached = await caches.match(request, { cacheName });
  const network = fetch(request)
    .then(async (response) => {
      await putBounded(cacheName, request, response.clone(), maxEntries);
      return response;
    })
    .catch(() => null);
  return cached || (await network) || Response.error();
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  const activeCaches = new Set([SHELL_CACHE, ASSET_CACHE, MEDIA_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && !activeCaches.has(key))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/wp-json/")) return;

  // HTML always comes from the network. Only the generic application shell
  // is used offline; account, checkout, dashboard, and private design pages
  // are never written to Cache Storage.
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/", { cacheName: SHELL_CACHE })));
    return;
  }

  // Vite hashes /assets files, so cache-first is safe across deployments.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request, ASSET_CACHE, MAX_ASSET_ENTRIES));
    return;
  }

  // Only checked-in public media is cached. Arbitrary same-origin images are
  // deliberately excluded so private/generated/customer files cannot leak
  // into a shared browser cache.
  if (url.pathname.startsWith("/uploads/") || url.pathname.startsWith("/models/")) {
    event.respondWith(staleWhileRevalidate(request, MEDIA_CACHE, MAX_MEDIA_ENTRIES));
  }
});
