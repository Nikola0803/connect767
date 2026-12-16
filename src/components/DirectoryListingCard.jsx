import { Link } from "react-router-dom";
import TierBadge from "./ui/TierBadge";
import { directoryCategories } from "../data/directory";
import { findIndustry } from "../data/industries";
import { isRentalBookingType, normalizeRentalRateUnit } from "../lib/bookingTypes";
import ListingCardCover from "./ui/ListingCardCover";
import { DIRECTORY_COVER_FRAME } from "../lib/imagePosition";
import { formatUsdCents } from "../lib/currency";
import ProfileNetworkActions from "./network/ProfileNetworkActions";

const getCategoryLabel = (slug) =>
  directoryCategories.find((category) => category.slug === slug)?.label || "";

const mainCategoryLabel = (listing) => {
  const industryParent = findIndustry(listing.industrySlug || listing.categorySlug)?.categorySlug;
  return (
    listing.parentCategoryLabel ||
    getCategoryLabel(listing.parentCategorySlug) ||
    getCategoryLabel(listing.categoryPath) ||
    getCategoryLabel(industryParent) ||
    getCategoryLabel(listing.categorySlug) ||
    "Other"
  );
};

const reviewCount = (listing) =>
  Number(listing.reviewCount ?? String(listing.reviews || "").replace(/\D/g, "")) || 0;

const industryLabel = (listing) => {
  const category = mainCategoryLabel(listing);
  const knownIndustry = findIndustry(listing.industrySlug || listing.categorySlug)?.label;
  const legacyLabel = listing.category?.includes("·")
    ? listing.category.split("·").slice(1).join("·").trim()
    : String(listing.category || "").trim();
  const industry = listing.industryLabel || knownIndustry || legacyLabel;

  return industry && industry.toLocaleLowerCase() !== category.toLocaleLowerCase()
    ? industry
    : category;
};

function BookingSignal({ listing }) {
  if (!listing.bookingEnabled) return null;
  const price = Number(listing.bookingPriceCents) > 0
    ? formatUsdCents(listing.bookingPriceCents, { decimals: 0 })
    : "Free";
  const detail = isRentalBookingType(listing.bookingType)
    ? `${price} / ${normalizeRentalRateUnit(listing.bookingRentalRateUnit, listing.bookingType)}`
    : `${price} · ${listing.bookingDurationMinutes || 30} min`;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-200 bg-primary-50 px-2.5 py-1 text-[10px] font-semibold text-primary-800 shadow-[0_6px_18px_rgba(31,112,78,0.08)] whitespace-nowrap">
      <i className="ri-calendar-check-line text-xs" />
      Book · {detail}
    </span>
  );
}

function ListingDetails({ listing, description, matchScore }) {
  const years = String(listing.yearsExperience ?? "").trim();
  const count = reviewCount(listing);
  return (
    <div className="mb-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-1.5 font-heading text-[clamp(1.3rem,7cqw,1.7rem)] font-semibold leading-tight tracking-tight text-primary-950 transition-colors group-hover:text-primary-700">
          <span className="line-clamp-2 [overflow-wrap:anywhere]">{listing.title}</span>
          {listing.verified && (
            <i className="ri-verified-badge-fill shrink-0 text-base text-primary-600" role="img" aria-label="Verified profile" title="Verified profile" />
          )}
        </h3>
        {matchScore !== undefined && (
          <span className="shrink-0 rounded-full bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-700">{matchScore}% Match</span>
        )}
      </div>
      <p data-testid="listing-highlights" className="mt-1 flex flex-wrap items-baseline gap-x-5 overflow-hidden text-[clamp(0.78rem,4cqw,0.9rem)] leading-snug text-foreground-600 [overflow-wrap:anywhere]">
        <span data-testid="listing-category-industry" className="font-semibold text-primary-600">{industryLabel(listing)}</span>
        {years && (
          <span className="relative">
            {/* The separator falls outside the row when experience wraps. */}
            <span className="absolute -left-3 text-foreground-400" aria-hidden="true">·</span>
            {years} {years === "1" ? "year" : "years"} of experience
          </span>
        )}
      </p>
      <div className="mt-1 flex items-center gap-1.5 text-[clamp(0.78rem,4cqw,0.9rem)] leading-snug text-foreground-600">
        <i aria-hidden="true" className="ri-map-pin-2-line shrink-0 text-primary-600" />
        <span className="truncate">{listing.location || "Location available on profile"}</span>
      </div>
      {description && (
        <p data-testid="listing-description-row" className="mt-2.5 line-clamp-2 max-w-3xl text-[clamp(0.78rem,4cqw,0.94rem)] leading-snug text-foreground-600 [overflow-wrap:anywhere]">
          {description}
        </p>
      )}
      {(listing.bookingEnabled || count > 0) && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          {listing.bookingEnabled && <BookingSignal listing={listing} />}
          {count > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-foreground-600">
              <i aria-hidden="true" className="ri-star-fill text-accent-500" />
              <strong className="text-foreground-900">{listing.rating}</strong>
              {count} {count === 1 ? "review" : "reviews"}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function ListingFooter({ listing, showNetwork, listView }) {
  return (
    <div className={`mt-auto flex flex-wrap items-center gap-2 border-t border-background-200 pt-3 ${listView ? "sm:justify-end" : ""}`}>
      {showNetwork && <ProfileNetworkActions profile={listing} directoryCard />}
      {/* Stretch the profile link across the card, keeping Follow independently clickable. */}
      <Link
        to={`/listings/${listing.slug}`}
        aria-label={`View profile for ${listing.title}`}
        className={`${listView ? "max-sm:ml-auto" : "ml-auto"} inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary-700 px-4 text-[clamp(0.78rem,4cqw,0.94rem)] font-semibold text-background-50 transition-colors after:absolute after:inset-0 after:z-20 after:rounded-[1.5rem] hover:bg-primary-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700 pointer-coarse:min-h-11 @max-[18rem]:px-3 @[21rem]:h-10 @[21rem]:px-5`}
      >
        View profile <i aria-hidden="true" className="ri-arrow-right-line shrink-0 @max-[16rem]:hidden" />
      </Link>
    </div>
  );
}

function RecentListingIdentity({ listing }) {
  const category = mainCategoryLabel(listing);

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[min(100%,5.75rem)] flex-1">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-accent-500" aria-hidden="true" />
            <p
              data-testid="listing-category-industry"
              className="truncate text-[10px] font-bold uppercase tracking-[0.16em] text-primary-700"
              title={category}
            >
              {category}
            </p>
          </div>
          <h3 className="text-lg mt-1 flex items-start gap-1.5 font-heading font-semibold leading-tight tracking-[-0.02em] text-foreground-950 transition-colors group-hover:text-primary-700">
            <span className="line-clamp-1">{listing.title}</span>
            {listing.verified && (
              <i
                className="ri-verified-badge-fill text-primary-600 text-base flex-shrink-0"
                title="Verified profile"
                aria-label="Verified profile"
                role="img"
              />
            )}
          </h3>
        </div>
        <span className="rounded-full border border-background-200 bg-background-100 px-2.5 py-1 font-label text-xs font-bold text-foreground-800 whitespace-nowrap" title="Price level">
          {listing.price}
        </span>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-foreground-600">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-50 text-primary-700">
          <i className="ri-map-pin-2-line text-sm" />
        </span>
        <span className="font-label truncate">{listing.location || "Location available on profile"}</span>
      </div>
    </>
  );
}

function Cover({ listing, view = "grid" }) {
  const listView = view === "list";
  const recentView = view === "recent";
  const frame = recentView ? "aspect-[16/9] bg-background-100" : `${DIRECTORY_COVER_FRAME} bg-white`;

  return (
    <div className={`relative flex-shrink-0 overflow-hidden rounded-[1.15rem] ${listView ? "m-2 sm:w-2/5 sm:max-w-64 sm:self-center" : "m-2 mb-0"}`}>
      <div className={`relative w-full overflow-hidden ${frame}`}>
        <ListingCardCover
          listing={listing}
          alt={`${listing.title} — ${industryLabel(listing)}`}
          sizes={listView ? "(min-width: 640px) 256px, 100vw" : "(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 100vw"}
          withBackdrop={recentView}
        />
      </div>
      <TierBadge tier={listing.badge} featured={listing.isFeatured} className="absolute left-3 top-3 z-20 shadow-[0_8px_22px_rgba(0,0,0,0.18)]" />
    </div>
  );
}

export default function DirectoryListingCard({
  listing,
  view = "grid",
  matchScore,
  className = "",
  compactRecent = false,
  showNetwork = false,
}) {
  const description = String(listing.description || "").trim();

  if (compactRecent) {
    return (
      <article
        data-testid="recent-listing-card"
        className={`content-auto-card group relative isolate flex flex-col rounded-[1.5rem] border border-background-200/90 bg-background-50 shadow-[0_10px_34px_rgba(37,30,20,0.07)] transition-all duration-300 before:absolute before:inset-x-6 before:top-0 before:z-20 before:h-[3px] before:rounded-b-full before:bg-gradient-to-r before:from-primary-500 before:via-primary-300 before:to-accent-400 hover:-translate-y-1 hover:border-primary-200 hover:shadow-[0_20px_48px_rgba(31,112,78,0.14)] ${className}`}
      >
        <Link to={`/listings/${listing.slug}`} className="flex h-full flex-col cursor-pointer">
          <Cover listing={listing} view="recent" />
          <div className="flex min-w-0 flex-1 flex-col p-3">
            <RecentListingIdentity listing={listing} />
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-background-200/70 pt-2.5">
              <BookingSignal listing={listing} />
              {!listing.bookingEnabled && (
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-primary-700">Directory</span>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-700 px-3 py-1.5 text-xs font-semibold text-background-50 shadow-[0_8px_20px_rgba(31,112,78,0.18)] transition-colors group-hover:bg-primary-800">
                View profile <i className="ri-arrow-right-line" />
              </span>
            </div>
          </div>
        </Link>
      </article>
    );
  }

  // List view must lay out immediately after switching from the grid in WebKit.
  const listView = view === "list";
  return (
    <article className={`@container group relative isolate flex flex-col rounded-[1.5rem] border border-background-200/90 bg-background-50 shadow-[0_6px_22px_rgba(37,30,20,0.05)] transition-shadow hover:shadow-[0_10px_28px_rgba(31,112,78,0.1)] ${listView ? "sm:flex-row" : "content-auto-card"} ${className}`}>
      <Cover listing={listing} view={view} />
      <div className="flex min-w-0 flex-1 flex-col px-[clamp(0.875rem,5cqw,1.25rem)] pb-3.5 pt-3 @[21rem]:py-4">
        <ListingDetails listing={listing} description={description} matchScore={matchScore} />
        <ListingFooter listing={listing} showNetwork={showNetwork} listView={listView} />
      </div>
    </article>
  );
}
