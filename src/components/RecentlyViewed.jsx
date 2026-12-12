import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getRecentlyViewed } from "../lib/recentlyViewed";
import DefaultListingCover from "./ui/DefaultListingCover";

function ListingThumbnail({ image, title }) {
  const [failed, setFailed] = useState(false);

  if (!image || failed) {
    return <DefaultListingCover title={title} compact />;
  }

  return (
    <>
      <img
        src={image}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className="absolute inset-0 z-10 h-full w-full object-contain"
      />
      <img
        src={image}
        alt=""
        loading="lazy"
        decoding="async"
        className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-lg"
      />
    </>
  );
}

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
        <div className="grid grid-cols-2 items-start gap-3 md:grid-cols-4">
          {items.map((item) => (
            <Link
              key={`${item.type}:${item.slug}`}
              to={item.type === "product" ? `/shop/${item.slug}` : `/listings/${item.slug}`}
              className="group overflow-hidden rounded-2xl border border-background-200 bg-background-50 shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg"
            >
              <div
                className={`relative overflow-hidden bg-background-100 ${item.type === "listing" ? "aspect-video" : "aspect-[4/3]"}`}
                aria-hidden="true"
              >
                {item.type === "listing" ? (
                  <div className="absolute inset-0">
                    <ListingThumbnail key={item.image} image={item.image} title={item.title} />
                  </div>
                ) : item.image ? (
                  <img src={item.image} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                ) : null}
              </div>
              <div className="p-3">
                <p className="truncate text-sm font-semibold text-foreground-950">{item.title}</p>
                <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-700">{item.type === "product" ? "Shop" : "Directory"}</p>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
