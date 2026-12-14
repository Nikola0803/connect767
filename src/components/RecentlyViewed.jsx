import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getRecentlyViewed } from "../lib/recentlyViewed";
import { wpClient } from "../lib/apiClient";
import { isLiveApi } from "../lib/config";
import DirectoryListingCard from "./DirectoryListingCard";

export default function RecentlyViewed() {
  const [items, setItems] = useState(() => getRecentlyViewed().slice(0, 4));
  const [legacyIds, setLegacyIds] = useState(new Map());
  const missingSlugs = items
    .filter((item) => item.type === "listing" && !item.id && item.slug)
    .map((item) => item.slug)
    .join(",");

  // Older history saved only the slug. Look up those IDs together for Follow
  // without delaying the cards or loading the entire directory.
  useEffect(() => {
    if (!isLiveApi || !missingSlugs) return;
    let current = true;
    wpClient.get("/listing", { slug: missingSlugs, _fields: "id,slug" })
      .then((rows) => {
        if (current) setLegacyIds(new Map(rows.map(({ slug, id }) => [slug, id])));
      })
      .catch(() => { /* The profile link still works without the network ID. */ });
    return () => { current = false; };
  }, [missingSlugs]);

  useEffect(() => {
    const refresh = () => setItems(getRecentlyViewed().slice(0, 4));
    window.addEventListener("storage", refresh);
    window.addEventListener("c767-recently-viewed", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("c767-recently-viewed", refresh);
    };
  }, []);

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
              listing={item.id ? item : { ...item, id: legacyIds.get(item.slug) }}
              className="h-full"
              recent
              showNetwork
            />
          ) : (
            <Link
              key={`${item.type}:${item.slug}`}
              to={`/shop/${item.slug}`}
              className="group flex h-full flex-col overflow-hidden rounded-[1.5rem] border border-background-200/90 bg-background-50 shadow-[0_10px_34px_rgba(37,30,20,0.07)] transition-all duration-300 hover:-translate-y-1.5 hover:border-primary-200 hover:shadow-[0_24px_60px_rgba(31,112,78,0.16)]"
            >
              <div className="relative m-2 mb-0 aspect-[16/9] overflow-hidden rounded-[1.15rem] bg-background-100" aria-hidden="true">
                {item.image ? (
                  <>
                    <img
                      src={item.image}
                      alt=""
                      loading="lazy"
                      className="absolute inset-0 h-full w-full scale-110 object-cover opacity-35 blur-xl"
                    />
                    <div className="absolute inset-0 bg-background-50/15" />
                    <img
                      src={item.image}
                      alt=""
                      loading="lazy"
                      className="relative z-[1] h-full w-full object-contain transition duration-300 group-hover:scale-[1.02]"
                    />
                  </>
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
