import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import DirectoryListingCard from "./DirectoryListingCard";
import { CardSkeleton, ErrorState } from "./ui/States";
import { useAsync } from "../hooks/useAsync";
import { getFeaturedListings } from "../data/repository";

const tabs = ["All", "Classified", "Free"];

function cardStep(track) {
  const [first, second] = track.querySelectorAll("[data-carousel-card]");
  return first && second ? second.offsetLeft - first.offsetLeft : first?.offsetWidth || track.clientWidth;
}

export default function Featured() {
  const { data: listings, loading, error, reload } = useAsync(() => getFeaturedListings(), []);
  const trackRef = useRef(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [savedSlugs, setSavedSlugs] = useState(new Set());
  const [activeTab, setActiveTab] = useState("All");

  const visibleListings = (listings || []).filter(
    (item) => activeTab === "All" || item.badge === activeTab
  );

  const selectTab = (tab) => {
    setActiveTab(tab);
    setActiveIndex(0);
    trackRef.current?.scrollTo({ left: 0, behavior: "auto" });
  };

  const scrollByCard = (direction) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({ left: direction * cardStep(track), behavior: "smooth" });
  };

  const scrollToIndex = (index) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollTo({ left: index * cardStep(track), behavior: "smooth" });
  };

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const handleScroll = () => {
      const step = cardStep(track);
      if (step > 0) setActiveIndex(Math.round(track.scrollLeft / step));
    };
    track.addEventListener("scroll", handleScroll, { passive: true });
    return () => track.removeEventListener("scroll", handleScroll);
  }, [listings]);

  const toggleSave = (e, slug) => {
    e.preventDefault();
    e.stopPropagation();
    setSavedSlugs((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) {
        next.delete(slug);
      } else {
        next.add(slug);
      }
      return next;
    });
  };

  return (
    <section className="w-full bg-background-100/50 px-3 py-4 md:px-8 lg:px-12">
      <div className="raised-panel mx-auto max-w-[84rem]">
        <div className="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent-100 text-accent-900 text-xs font-medium mb-4">
              <i className="ri-sparkling-2-line" />
              This week's picks
            </div>
            <h2 className="font-heading text-3xl md:text-5xl font-light text-foreground-950 leading-tight max-w-2xl">
              <span className="text-accent-500 italic">Trending Listings</span>
            </h2>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center flex-wrap gap-1.5">
              {tabs.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => selectTab(tab)}
                  className={`inline-flex items-center px-3.5 py-2 text-sm font-medium rounded-full border transition-all whitespace-nowrap cursor-pointer ${
                    activeTab === tab
                      ? "bg-primary-500 text-background-50 border-primary-500"
                      : "bg-background-50 text-foreground-700 border-background-200/70 hover:border-background-300 hover:bg-background-100"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <div className="hidden md:flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                aria-label="Previous listings"
                onClick={() => scrollByCard(-1)}
                className="w-10 h-10 flex items-center justify-center rounded-full border border-background-300 bg-background-50 text-foreground-700 hover:bg-background-100 cursor-pointer transition-colors"
              >
                <i className="ri-arrow-left-line" />
              </button>
              <button
                type="button"
                aria-label="Next listings"
                onClick={() => scrollByCard(1)}
                className="w-10 h-10 flex items-center justify-center rounded-full border border-background-300 bg-background-50 text-foreground-700 hover:bg-background-100 cursor-pointer transition-colors"
              >
                <i className="ri-arrow-right-line" />
              </button>
            </div>
          </div>
        </div>

        {loading && (
          <CardSkeleton
            count={4}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5 md:gap-6"
          />
        )}

        {error && <ErrorState message="Couldn't load featured listings." onRetry={reload} />}

        {!loading && !error && visibleListings.length === 0 && (
          <p className="text-center text-sm text-foreground-600 py-10">
            No {activeTab.toLowerCase()} listings right now — check back soon.
          </p>
        )}

        {!loading && !error && visibleListings.length > 0 && (
          <>
            <div
              ref={trackRef}
              data-nosnippet=""
              className="flex gap-5 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-2 -mx-4 px-4 md:mx-0 md:px-0 no-scrollbar"
            >
              {visibleListings.map((item) => (
                <div
                  key={item.slug}
                  data-carousel-card
                  className="snap-start flex-shrink-0 w-[82%] max-sm:min-w-[min(100%,16rem)] sm:w-[46%] lg:w-[31.5%] xl:w-[calc(25%-15px)]"
                >
                  <DirectoryListingCard
                    listing={item}
                    className="h-full"
                    showNetwork
                    saved={savedSlugs.has(item.slug)}
                    onToggleSaved={(event, listing) => toggleSave(event, listing.slug)}
                  />
                </div>
              ))}
            </div>

            {visibleListings.length > 1 && (
              <div className="mt-2 flex flex-wrap items-center justify-center">
                {visibleListings.map((item, i) => (
                  <button
                    key={item.slug}
                    type="button"
                    aria-label={`Go to slide ${i + 1}`}
                    aria-current={i === activeIndex ? "true" : undefined}
                    onClick={() => scrollToIndex(i)}
                    className="grid size-11 cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-primary-600 md:size-7"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 rounded-full transition-all ${i === activeIndex ? "w-6 bg-primary-500" : "w-1.5 bg-background-300"}`}
                    />
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        <div className="mt-8 flex justify-center">
          <Link
            className="inline-flex max-w-full items-center justify-center gap-2 rounded-md border border-background-300 bg-background-50 px-6 py-3 text-center text-sm font-semibold text-foreground-950 hover:bg-background-200/60"
            to="/listings"
          >
            Browse Directory
            <i className="ri-arrow-right-line" />
          </Link>
        </div>
      </div>
    </section>
  );
}
