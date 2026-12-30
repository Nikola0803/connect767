import { useEffect, useState } from "react";
import { getRecentListingBadges } from "../data/repository";
import { Link } from "react-router-dom";
import { DIRECTORY_COVER_FRAME } from "../lib/imagePosition";
import { getRecentlyViewed } from "../lib/recentlyViewed";
import DirectoryListingCard, { CardActionPill } from "./DirectoryListingCard";

export default function RecentlyViewed() {
  const [items, setItems] = useState(() => getRecentlyViewed().slice(0, 4));

  useEffect(() => {
    const refresh = () => setItems(getRecentlyViewed().slice(0, 4));
    window.addEventListener("storage", refresh);
    window.addEventListener("c767-recently-viewed", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("c767-recently-viewed", refresh);
    };
  }, []);

  const [badges, setBadges] = useState([]);
  useEffect(() => {
    let current = true;
    const slugs = items.filter((item) => item.type === "listing").map((item) => item.slug);
    getRecentListingBadges(slugs).then((rows) => {
      if (current) setBadges(rows.map(({ slug, verified, paidClassified }) => ({ slug, verified, paidClassified })));
    }).catch(() => {
      if (current) setBadges([]);
    });
    return () => { current = false; };
  }, [items]);

  if (items.length === 0) return null;

  return (
    <section className="bg-background-50 px-4 pb-4 pt-6 md:px-8 lg:px-12" aria-labelledby="recently-viewed-heading">
      <div className="raised-panel mx-auto max-w-[84rem]">
        <div className="mb-5 flex items-end justify-between gap-4">
          <div>
            <p className="font-label text-[10px] font-bold uppercase tracking-[0.2em] text-primary-700">Continue exploring</p>
            <h2 id="recently-viewed-heading" className="mt-1 font-heading text-2xl font-semibold text-foreground-950">Recently viewed</h2>
          </div>
          <Link to="/listings" className="text-xs font-bold text-primary-800 hover:text-primary-600">Explore more</Link>
        </div>
        <div className="directory-card-grid" data-nosnippet="">
          {items.map((item) => item.type === "listing" ? (
            <DirectoryListingCard
              key={`${item.type}:${item.slug}`}
              listing={{ ...item, ...badges.find((row) => row.slug === item.slug) }}
              className="h-full"
              compactRecent
            />
          ) : (
            <Link
              key={`${item.type}:${item.slug}`}
              to={`/shop/${item.slug}`}
              className="@container group/card-action flex h-full flex-col overflow-hidden rounded-[1.5rem] border border-background-200/90 bg-background-50 shadow-[0_10px_34px_rgba(37,30,20,0.07)] transition-all duration-300 hover:-translate-y-1.5 hover:border-primary-200 hover:shadow-[0_24px_60px_rgba(31,112,78,0.16)]"
            >
              <div className="m-2 mb-0 shrink-0 overflow-hidden rounded-[1.15rem]">
                <div className={`relative w-full ${DIRECTORY_COVER_FRAME} bg-background-100`} aria-hidden="true">
                  {item.image ? (
                    <>
                      <img
                        src={item.image}
                        alt=""
                        loading="lazy"
                        className="listing-cover-media absolute inset-0 w-full scale-110 object-cover opacity-35 blur-xl"
                      />
                      <div className="absolute inset-0 bg-background-50/15" />
                      <img
                        src={item.image}
                        alt=""
                        loading="lazy"
                        className="listing-cover-media absolute inset-0 w-full object-contain"
                      />
                    </>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-1 flex-col p-3">
                <p className="line-clamp-1 font-heading text-card-name font-semibold leading-tight text-foreground-950">{item.title}</p>
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-background-200/70 pt-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary-700">Shop</p>
                  <CardActionPill>View product</CardActionPill>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
