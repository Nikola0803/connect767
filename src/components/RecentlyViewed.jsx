import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getListingBySlug } from "../data/repository";
import { getRecentlyViewed } from "../lib/recentlyViewed";
import DirectoryListingCard from "./DirectoryListingCard";

const visibleHistory = () => getRecentlyViewed().slice(0, 4);

export default function RecentlyViewed({ loadListing = getListingBySlug }) {
  const [items, setItems] = useState(() => getRecentlyViewed().slice(0, 4));

  useEffect(() => {
    let cancelled = false;
    let refreshVersion = 0;

    const refresh = async () => {
      const version = ++refreshVersion;
      const savedItems = visibleHistory();
      setItems(savedItems);

      // Local storage preserves the discovery order, but its listing fields
      // are only a snapshot from the last profile visit. Hydrate those rows
      // from the canonical listing endpoint so edits such as a new location,
      // title or cover photo cannot leave a stale Recently viewed card behind.
      const currentItems = await Promise.all(savedItems.map(async (item) => {
        if (item.type !== "listing") return item;
        try {
          const current = await loadListing(item.slug);
          return current
            ? { ...item, ...current, type: "listing", viewedAt: item.viewedAt }
            : item;
        } catch {
          // Recently viewed is optional discovery UI. Keep the saved card
          // usable if one background refresh is temporarily unavailable.
          return item;
        }
      }));

      if (!cancelled && version === refreshVersion) setItems(currentItems);
    };

    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener("c767-recently-viewed", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", refresh);
      window.removeEventListener("c767-recently-viewed", refresh);
    };
  }, [loadListing]);

  if (items.length === 0) return null;

  return (
    <section className="bg-background-50 px-3 pb-4 pt-6 md:px-8 lg:px-12" aria-labelledby="recently-viewed-heading">
      <div className="raised-panel mx-auto max-w-[84rem]">
        <div className="mb-5 flex items-end justify-between gap-4">
          <div>
            <p className="font-label text-[10px] font-bold uppercase tracking-[0.2em] text-primary-700">Continue exploring</p>
            <h2 id="recently-viewed-heading" className="mt-1 font-heading text-2xl font-semibold text-foreground-950">Recently viewed</h2>
          </div>
          <Link to="/listings" className="text-xs font-bold text-primary-800 hover:text-primary-600">Explore more</Link>
        </div>
        <div className="directory-card-grid">
          {items.map((item) => item.type === "listing" ? (
            <DirectoryListingCard
              key={`${item.type}:${item.slug}`}
              listing={item}
              className="h-full"
              compactRecent
            />
          ) : (
            <Link
              key={`${item.type}:${item.slug}`}
              to={`/shop/${item.slug}`}
              className="group flex h-full flex-col overflow-hidden rounded-[1.5rem] border border-background-200/90 bg-background-50 shadow-[0_10px_34px_rgba(37,30,20,0.07)] transition-all duration-300 hover:-translate-y-1.5 hover:border-primary-200 hover:shadow-[0_24px_60px_rgba(31,112,78,0.16)]"
            >
              <div
                data-testid="recent-product-image-frame"
                className="relative m-2 mb-0 flex aspect-[16/9] items-center justify-center overflow-hidden rounded-[1.15rem] bg-background-100"
              >
                {item.image ? (
                  <img
                    data-testid="recent-product-image"
                    src={item.image}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    className="block h-full w-full max-h-full max-w-full object-contain object-center"
                  />
                ) : null}
              </div>
              <div className="flex flex-1 flex-col p-3">
                <p className="line-clamp-1 font-heading text-[1.1rem] font-semibold leading-tight text-foreground-950">{item.title}</p>
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-background-200/70 pt-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary-700">Shop</p>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-700 px-3 py-1.5 text-xs font-semibold text-background-50">
                    View product <i className="ri-arrow-right-line" />
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
