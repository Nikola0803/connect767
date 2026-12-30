import { afterEach, expect, it, vi } from "vitest";
import { wpClient } from "../lib/apiClient";
import { getFeaturedListings, getListings } from "./repository";

vi.mock("../lib/config", () => ({ isLiveApi: true }));
vi.mock("../lib/apiClient", () => ({
  wpClient: { get: vi.fn() }, customClient: {}, wcStoreClient: {},
  getStoredToken: vi.fn(), getStoredUser: vi.fn(),
}));

afterEach(() => {
  vi.restoreAllMocks();
  wpClient.get.mockReset();
});

function row(id, tier = "Classified", acf = {}) {
  return { id, slug: "listing-" + id, title: "Listing " + id, acf: { tier, ...acf } };
}

it("includes active Classified grants independently of promotion dates, and promoted Free profiles", async () => {
  const rows = [
    row(1, "Classified", { payment_status: "paid", featured: false }),
    row(2, "Classified", { payment_status: "n/a", featured: true, featured_until: "2000-01-01" }),
    row(3, "Free", { featured: true }),
    row(4, "Featured"),
    row(5, "Free", { featured: true, featured_until: "2000-01-01" }),
    row(6, "Free", { payment_status: "n/a" }),
    row(7, "Classified", { payment_status: "unpaid" }),
    row(8, "Classified", { payment_status: "refunded" }),
  ];
  wpClient.get.mockResolvedValue(rows);
  const cards = await getFeaturedListings();
  expect(cards.map(c => c.id).sort()).toEqual([1, 2, 3, 4]);
  expect(cards.find(c => c.id === 1)).toMatchObject({ badge: "Classified", isFeatured: false });
  expect(cards.filter(c => c.badge === "Free")).toHaveLength(2);
  expect(await getListings()).toHaveLength(8);
});

it("reads beyond the first 100 published rows and deduplicates overlapping pages", async () => {
  wpClient.get.mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => row(i + 1)))
    .mockResolvedValueOnce([row(100), row(101)]);
  const cards = await getFeaturedListings();
  expect(cards).toHaveLength(101);
  expect(new Set(cards.map(c => c.slug)).size).toBe(101);
  expect(wpClient.get.mock.calls[1][1]).toMatchObject({ page: 2, status: "publish" });
  expect(wpClient.get.mock.calls[0][1]).not.toHaveProperty("featured");
});

it("leads with newest Classified listings, then newest promotions, consistently across loads", async () => {
  wpClient.get.mockResolvedValue([
    { ...row(8, "Free", { featured: true }), date_gmt: "2026-12-20T12:00:00" },
    { ...row(7), date_gmt: "2026-12-10T09:00:00" },
    row(9),
    { ...row(2), date_gmt: "2026-12-10T12:00:00" },
    { ...row(3), date_gmt: "2026-12-10T12:00:00" },
    { ...row(1, "Featured"), date_gmt: "2026-12-21T12:00:00" },
  ]);
  for (let load = 0; load < 2; load++) {
    expect((await getFeaturedListings()).map(c => c.id)).toEqual([3, 2, 7, 9, 1, 8]);
  }
  expect(wpClient.get.mock.calls[0][1]._fields.split(",")).toContain("date_gmt");
});
