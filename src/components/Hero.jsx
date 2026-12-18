import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { heroImage, heroMobileImage, heroMobileMedia } from "../data/content";
import { getListings, getProducts } from "../data/repository";
export default function Hero() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [searchScope, setSearchScope] = useState("directory");
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  // The trending-category pills that used to sit under the search bar were
  // removed. Their getHomeCategories() fetch went with them — leaving it
  // would have been a request on every homepage load feeding nothing. The
  // same data still powers the "Browse by category" section (Categories.jsx).

  const goToDirectory = (params) => {
    const search = new URLSearchParams();
    if (params.q) search.set("q", params.q);
    if (params.category) search.set("category", params.category);
    navigate(`/listings${search.toString() ? `?${search.toString()}` : ""}`);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const value = query.trim();
    if (searchScope === "shop") {
      navigate(`/shop${value ? `?q=${encodeURIComponent(value)}` : ""}`);
      return;
    }
    goToDirectory({ q: value });
  };

  const placeholder = searchScope === "shop"
    ? "Search products & apparel"
    : "Search businesses & services";

  useEffect(() => {
    const value = query.trim();
    setActiveSuggestion(-1);
    if (value.length < 2) {
      setSuggestions([]);
      return undefined;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const records = searchScope === "shop"
          ? await getProducts()
          : await getListings({ search: value });
        if (!active) return;
        const normalizedQuery = value.toLowerCase();
        const matches = records
          .filter((record) => {
            const haystack = [record.title, record.category, record.location, record.description]
              .filter(Boolean)
              .join(" ")
              .toLowerCase();
            return haystack.includes(normalizedQuery);
          })
          .slice(0, 6)
          .map((record) => ({
            slug: record.slug,
            title: record.title,
            meta: searchScope === "shop"
              ? record.category || "Shop"
              : [record.category, record.location].filter(Boolean).join(" · "),
            href: searchScope === "shop" ? `/shop/${record.slug}` : `/listings/${record.slug}`,
          }));
        setSuggestions(matches);
        setSuggestionsOpen(true);
      } catch {
        if (active) setSuggestions([]);
      }
    }, 240);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, searchScope]);

  const selectSuggestion = (suggestion) => {
    setSuggestionsOpen(false);
    navigate(suggestion.href);
  };

  const handleSearchKeyDown = (event) => {
    if (!suggestionsOpen || suggestions.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveSuggestion((current) => (current + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveSuggestion((current) => (current <= 0 ? suggestions.length - 1 : current - 1));
    } else if (event.key === "Enter" && activeSuggestion >= 0) {
      event.preventDefault();
      selectSuggestion(suggestions[activeSuggestion]);
    } else if (event.key === "Escape") {
      setSuggestionsOpen(false);
    }
  };

  return (
    <section className="relative flex min-h-[560px] w-full items-center overflow-hidden sm:min-h-[680px] md:min-h-[820px]">
      <div className="absolute inset-0">
        <picture>
          <source media={heroMobileMedia} srcSet={heroMobileImage} />
          <img
            alt="Local town street at golden hour"
            fetchPriority="high"
            decoding="async"
            className="absolute inset-0 !h-full !w-full object-cover object-top"
            src={heroImage}
          />
        </picture>
        <div className="absolute inset-0 bg-gradient-to-b from-foreground-950/60 via-foreground-950/35 to-foreground-950/70" />
      </div>
      <div className="relative z-10 w-full translate-y-16 px-4 pb-16 pt-20 sm:translate-y-14 md:translate-y-28 md:px-8 md:pb-12 md:pt-20 lg:px-12">
        <div className="w-full max-w-7xl mx-auto text-center">
          <h1 className="text-balance font-heading text-background-50 text-[clamp(1.2rem,6.2vw,2.05rem)] sm:text-[clamp(2.05rem,4.15vw,4.05rem)] font-semibold leading-[0.98] tracking-[-0.045em] sm:tracking-[-0.035em]">
            Dominica’s <span className="italic text-accent-400">Online Directory</span>
          </h1>
          <p className="mx-auto mt-1.5 max-w-fit font-heading text-background-50 text-[clamp(0.78rem,1.1vw,1rem)] font-semibold leading-[0.98] tracking-[-0.035em]">
            Discover Dominican Talent Worldwide
          </p>
          <form onSubmit={handleSubmit} className="mx-auto mt-5 max-w-5xl">
            <div className="flex flex-col rounded-[1.35rem] bg-background-50 p-1.5 shadow-[0_14px_45px_rgba(0,0,0,0.25)] transition-shadow focus-within:shadow-[0_18px_55px_rgba(0,0,0,0.34)] lg:flex-row lg:items-center lg:rounded-full">
              <div className="flex flex-wrap items-center gap-1 rounded-full bg-background-100 p-1 lg:mr-1 lg:flex-nowrap flex-shrink-0">
                {[
                  { value: "directory", label: "Directory", icon: "ri-map-pin-2-line" },
                  { value: "shop", label: "Shop", icon: "ri-shopping-bag-3-line" },
                ].map((scope) => (
                  <button
                    key={scope.value}
                    type="button"
                    aria-pressed={searchScope === scope.value}
                    onClick={() => setSearchScope(scope.value)}
                    className={`flex-1 lg:flex-none inline-flex min-h-11 lg:min-h-10 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition-all cursor-pointer ${
                      searchScope === scope.value
                        ? "bg-background-50 text-primary-800 shadow-sm"
                        : "text-foreground-500 hover:text-foreground-800"
                    }`}
                  >
                    <i className={scope.icon} aria-hidden="true" />
                    {scope.label}
                  </button>
                ))}
              </div>
              <div className="relative flex-1 min-w-0">
                <i className="ri-search-line absolute left-4 sm:left-5 top-1/2 -translate-y-1/2 text-primary-800 text-xl pointer-events-none" />
                <input
                  aria-label={`Search the ${searchScope}`}
                  className="w-full h-12 sm:h-14 pl-12 sm:pl-14 pr-4 bg-transparent text-foreground-950 placeholder-foreground-500 focus:outline-none font-label text-sm"
                  placeholder={placeholder}
                  type="search"
                  enterKeyHint="search"
                  value={query}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={suggestionsOpen && suggestions.length > 0}
                  aria-controls="home-search-suggestions"
                  onChange={(e) => setQuery(e.target.value)}
                  onFocus={() => suggestions.length > 0 && setSuggestionsOpen(true)}
                  onBlur={() => window.setTimeout(() => setSuggestionsOpen(false), 140)}
                  onKeyDown={handleSearchKeyDown}
                />
                {suggestionsOpen && suggestions.length > 0 && (
                  <div
                    id="home-search-suggestions"
                    role="listbox"
                    className="absolute left-0 right-0 top-[calc(100%+0.65rem)] z-30 overflow-hidden rounded-2xl border border-background-200 bg-background-50 p-1.5 text-left shadow-[0_18px_45px_rgba(8,43,27,0.22)]"
                  >
                    {suggestions.map((suggestion, index) => (
                      <button
                        key={`${suggestion.href}-${index}`}
                        type="button"
                        role="option"
                        aria-selected={activeSuggestion === index}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => selectSuggestion(suggestion)}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 transition-colors ${activeSuggestion === index ? "bg-primary-50" : "hover:bg-background-100"}`}
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-800">
                          <i className={searchScope === "shop" ? "ri-shopping-bag-3-line" : "ri-map-pin-2-line"} aria-hidden="true" />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-foreground-950">{suggestion.title}</span>
                          <span className="block truncate text-[11px] text-foreground-500">{suggestion.meta}</span>
                        </span>
                        <i className="ri-arrow-right-up-line ml-auto text-primary-700" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-background-200 pt-2 lg:border-t-0 lg:pl-2 lg:pt-0">
                <Link
                  to="/match"
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-primary-600 px-5 text-sm font-semibold text-background-50 transition-colors hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 focus-visible:ring-offset-2 sm:min-h-12 lg:w-auto lg:min-w-28"
                >
                  <i className="ri-sparkling-2-fill" aria-hidden="true" />
                  AI Match
                </Link>
              </div>
            </div>
          </form>
          <div className="mt-4 grid grid-cols-3 items-center gap-1 text-[9px] font-semibold text-background-50/85 sm:flex sm:flex-wrap sm:justify-center sm:text-[11px]">
            <Link to="/listings?tier=Classified" className="inline-flex min-w-0 items-center justify-center gap-1 rounded-full px-1 py-2 text-center leading-tight transition-colors hover:bg-background-50/15 hover:text-background-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300 sm:shrink-0 sm:gap-1.5 sm:whitespace-nowrap sm:px-3">
              <i className="ri-award-line shrink-0 text-accent-300" aria-hidden="true" />
              <span>Classifieds</span>
            </Link>
            <Link to="/listings?booking=true" className="inline-flex min-w-0 items-center justify-center gap-1 rounded-full px-1 py-2 text-center leading-tight transition-colors hover:bg-background-50/15 hover:text-background-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300 sm:shrink-0 sm:gap-1.5 sm:whitespace-nowrap sm:px-3">
              <i className="ri-calendar-check-line shrink-0 text-accent-300" aria-hidden="true" />
              <span className="sm:hidden">Book Services</span><span className="hidden sm:inline">Book Services &amp; Rentals</span>
            </Link>
            <Link to="/listings/submit?tier=free" className="inline-flex min-w-0 items-center justify-center gap-1 rounded-full px-1 py-2 text-center leading-tight transition-colors hover:bg-background-50/15 hover:text-background-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300 sm:shrink-0 sm:gap-1.5 sm:whitespace-nowrap sm:px-3">
              <i className="ri-add-circle-line shrink-0 text-accent-300" aria-hidden="true" />
              <span className="sm:hidden">List Free</span><span className="hidden sm:inline">List for Free</span>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
