const entries = new Map();

const DEFAULT_FRESH_MS = 2 * 60 * 1000;
const DEFAULT_STALE_MS = 10 * 60 * 1000;
const directoryRead = /\/wp\/v2\/listing(?:_category)?\/?(?:\?|$)/;
export const DIRECTORY_FRESH_MS = 15_000;
export const LISTING_PUBLISHED = "c767-listing-published";

function invalidateDirectory() {
  for (const key of entries.keys()) {
    if (directoryRead.test(key)) entries.delete(key);
  }
  window.dispatchEvent(new Event(LISTING_PUBLISHED));
}

// A tab can still have a cached directory when its directory page is unmounted.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === LISTING_PUBLISHED && event.newValue) invalidateDirectory();
  });
}

export function notifyListingPublished(result) {
  if ((result?.listingStatus ?? result?.status) === "publish" && typeof window !== "undefined") {
    invalidateDirectory();
    try {
      // Signal other tabs without storing any listing, owner or payment details.
      window.localStorage.setItem(LISTING_PUBLISHED, String(Date.now()));
    } catch {
      // Storage can be disabled. Same-tab invalidation still applies.
    }
  }
  return result;
}

function refreshEntry(key, loader, freshMs, staleMs, previous) {
  const pending = Promise.resolve()
    .then(loader)
    .then((data) => {
      // A request started before publication must never replace fresher data.
      if (entries.get(key)?.pending !== pending) return data;
      const now = Date.now();
      entries.set(key, {
        data,
        freshUntil: now + freshMs,
        staleUntil: now + staleMs,
        pending: null,
      });
      return data;
    })
    .catch((error) => {
      if (entries.get(key)?.pending !== pending) throw error;
      if (previous?.data !== undefined && previous.staleUntil > Date.now()) {
        entries.set(key, { ...previous, pending: null });
      } else {
        entries.delete(key);
      }
      throw error;
    });

  entries.set(key, {
    data: previous?.data,
    freshUntil: previous?.freshUntil || 0,
    staleUntil: previous?.staleUntil || 0,
    pending,
  });
  return pending;
}

/**
 * Small stale-while-revalidate cache for public API reads. Fresh results are
 * returned immediately, concurrent requests share one promise, and recently
 * expired data stays visible while a background refresh runs.
 */
export function cachedRequest(key, loader, options = {}) {
  // Directory pages must await the refreshed result instead of rendering an
  // expired snapshot once and missing the background update until navigation.
  const directory = directoryRead.test(key);
  const freshMs = options.freshMs ?? (directory ? DIRECTORY_FRESH_MS : DEFAULT_FRESH_MS);
  const staleMs = Math.max(options.staleMs ?? (directory ? freshMs : DEFAULT_STALE_MS), freshMs);
  const now = Date.now();
  const entry = entries.get(key);

  if (entry?.data !== undefined && entry.freshUntil > now) {
    return Promise.resolve(entry.data);
  }

  if (entry?.data !== undefined && entry.staleUntil > now) {
    if (!entry.pending) {
      refreshEntry(key, loader, freshMs, staleMs, entry).catch(() => {});
    }
    return Promise.resolve(entry.data);
  }

  if (entry?.pending) return entry.pending;
  return refreshEntry(key, loader, freshMs, staleMs, entry);
}

export function clearRequestCache() {
  entries.clear();
}

export function requestCacheSize() {
  return entries.size;
}
