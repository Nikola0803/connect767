import { beforeEach, describe, expect, it, vi } from "vitest";
import { cachedRequest, clearRequestCache, DIRECTORY_FRESH_MS, LISTING_PUBLISHED, notifyListingPublished, requestCacheSize } from "./requestCache";

beforeEach(() => {
  clearRequestCache();
  vi.useRealTimers();
});

describe("cachedRequest", () => {
  it("deduplicates concurrent reads and reuses a fresh result", async () => {
    const loader = vi.fn().mockResolvedValue({ id: 1 });
    const [first, second] = await Promise.all([
      cachedRequest("listings", loader),
      cachedRequest("listings", loader),
    ]);

    expect(first).toEqual({ id: 1 });
    expect(second).toEqual({ id: 1 });
    expect(await cachedRequest("listings", loader)).toEqual({ id: 1 });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(requestCacheSize()).toBe(1);
  });

  it("returns stale data immediately while refreshing it", async () => {
    vi.useFakeTimers();
    const loader = vi.fn()
      .mockResolvedValueOnce("first")
      .mockResolvedValueOnce("second");

    expect(await cachedRequest("products", loader, { freshMs: 100, staleMs: 1000 })).toBe("first");
    vi.advanceTimersByTime(150);
    expect(await cachedRequest("products", loader, { freshMs: 100, staleMs: 1000 })).toBe("first");
    await vi.runAllTimersAsync();
    expect(await cachedRequest("products", loader, { freshMs: 100, staleMs: 1000 })).toBe("second");
    expect(loader).toHaveBeenCalledTimes(2);
  });
});

describe("published listing visibility", () => {
  const listings = "https://example.org/wp-json/wp/v2/listing?per_page=100";
  const categories = "https://example.org/wp-json/wp/v2/listing_category?per_page=100";

  it("awaits a fresh directory result on re-entry, while still sharing the request", async () => {
    vi.useFakeTimers();
    const loader = vi.fn().mockResolvedValueOnce("before").mockResolvedValueOnce("after");
    expect(await cachedRequest(listings, loader)).toBe("before");
    vi.advanceTimersByTime(DIRECTORY_FRESH_MS);
    expect(await Promise.all([cachedRequest(listings, loader), cachedRequest(listings, loader)])).toEqual(["after", "after"]);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("invalidates listing pages and categories only on confirmed publication", async () => {
    localStorage.removeItem(LISTING_PUBLISHED);
    const product = "https://example.org/wp-json/wp/v2/product";
    for (const key of [listings, categories, product]) await cachedRequest(key, () => "before");
    for (const status of ["pending", "draft", "paid"]) notifyListingPublished({ status });
    expect(requestCacheSize()).toBe(3);
    expect(localStorage.getItem(LISTING_PUBLISHED)).toBeNull();
    const result = { status: "paid", listingStatus: "publish", title: "Sensitive title" };
    expect(notifyListingPublished(result)).toBe(result);
    expect(requestCacheSize()).toBe(1);
    expect(await cachedRequest(product, () => "after")).toBe("before");
    expect(localStorage.getItem(LISTING_PUBLISHED)).toMatch(/^\d+$/);
  });

  it("still refreshes this tab when browser storage is unavailable", async () => {
    await cachedRequest(listings, () => "before");
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Blocked"); });
    try {
      notifyListingPublished({ status: "publish" });
      expect(await cachedRequest(listings, () => "after")).toBe("after");
    } finally {
      spy.mockRestore();
    }
  });

  it("receives a publication from another tab even with no directory mounted", async () => {
    await cachedRequest(listings, () => "before");
    window.dispatchEvent(new StorageEvent("storage", { key: LISTING_PUBLISHED, newValue: "1" }));
    expect(await cachedRequest(listings, () => "after")).toBe("after");
  });

  it.each([true, false])("protects the new entry when an old request settles (failed=%s)", async (failed) => {
    let finish;
    const old = cachedRequest(listings, () => new Promise((resolve, reject) => {
      finish = () => failed ? reject(new Error("Network")) : resolve("before");
    }));
    notifyListingPublished({ status: "publish" });
    expect(await cachedRequest(listings, () => "after")).toBe("after");
    finish();
    await old.catch(() => {});
    expect(await cachedRequest(listings, () => "should not load")).toBe("after");
  });
});
