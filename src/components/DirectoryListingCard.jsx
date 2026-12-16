import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import TierBadge from "./ui/TierBadge";
import { directoryCategories } from "../data/directory";
import { findIndustry } from "../data/industries";
import { isRentalBookingType, normalizeRentalRateUnit } from "../lib/bookingTypes";
import DefaultListingCover from "./ui/DefaultListingCover";
import { imageCropStyle, normalizeImageFit, resolveSmartImageFit } from "../lib/imagePosition";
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
    : "Industry not specified";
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

function RatingSignal({ listing }) {
  const count = reviewCount(listing);
  if (count === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground-600">
        <i className="ri-sparkling-line text-accent-500" />
        <span>New<span className="@max-[5.125rem]/score:sr-only"> listing</span></span>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <span className="inline-flex items-center gap-1 text-sm font-semibold text-foreground-950">
        <i className="ri-star-fill text-accent-500" />
        {listing.rating}
      </span>
      <span className="text-xs text-foreground-500 font-label @max-[3.5rem]/score:sr-only">
        <span className="@max-[6rem]/score:sr-only">{count} {count === 1 ? "review" : "reviews"}</span>
        <span className="@min-[6rem]/score:hidden" aria-hidden="true">({count})</span>
      </span>
    </span>
  );
}

function ListingFooter({ listing, showNetwork, listView = false }) {
  return (
    <div className={`mt-auto grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-y-2 border-t border-background-200/70 ${listView ? "pt-4" : "pt-3"}`}>
      <div className="flex min-w-0 flex-wrap items-center gap-3 @max-[50rem]:contents">
        <div className="@container/score flex min-w-0 flex-1 items-center">
          <RatingSignal listing={listing} />
        </div>
        {listView && listing.bookingEnabled && (
          <div className="@max-[50rem]:order-first @max-[50rem]:col-span-full">
            <BookingSignal listing={listing} />
          </div>
        )}
      </div>
      {showNetwork && <ProfileNetworkActions profile={listing} directoryCard />}
      {/* Stretch the profile link across the card, keeping Follow independently clickable. */}
      <Link
        to={`/listings/${listing.slug}`}
        aria-label={`View profile for ${listing.title}`}
        className={`col-start-3 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-primary-700 text-xs font-semibold text-background-50 shadow-[0_8px_20px_rgba(31,112,78,0.2)] transition-colors after:absolute after:inset-0 after:z-20 after:rounded-[1.5rem] hover:bg-primary-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700 ${listView ? "px-3.5 py-2" : "px-3 py-1.5"} ${showNetwork ? "@max-[21rem]:px-2.5" : ""}`}
      >
        View profile <i aria-hidden="true" className={`ri-arrow-right-line shrink-0 ${showNetwork ? "@max-[19.5rem]:hidden" : ""}`} />
      </Link>
    </div>
  );
}

function ListingIdentity({ listing, compact = false, alignGridRows = false, recent = false }) {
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
          <h3 className={`${recent ? "text-lg" : compact ? "text-xl" : "text-[1.22rem]"} ${alignGridRows ? "min-h-[2lh]" : ""} mt-1 flex items-start gap-1.5 font-heading font-semibold leading-tight tracking-[-0.02em] text-foreground-950 transition-colors group-hover:text-primary-700`}>
            <span className={recent ? "line-clamp-1" : "line-clamp-2"}>{listing.title}</span>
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
      <div className={`${recent ? "mt-1.5" : "mt-2"} flex items-center gap-1.5 text-xs text-foreground-600`}>
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-50 text-primary-700">
          <i className="ri-map-pin-2-line text-sm" />
        </span>
        <span className="font-label truncate">{listing.location || "Location available on profile"}</span>
      </div>
    </>
  );
}

function ListingHighlights({ listing }) {
  const experience = listing.yearsExperience
    ? String(listing.yearsExperience)
    : "Not provided";
  return (
    <div data-testid="listing-highlights" className="mt-2 flex min-h-[3.45rem] flex-wrap items-stretch gap-1.5">
      <div className="flex min-w-[min(100%,4.75rem)] flex-[0.7] flex-col justify-between rounded-lg border border-background-200 bg-background-100/75 px-2.5 py-2">
        <span className="block text-[8px] font-semibold uppercase tracking-[0.08em] text-foreground-500">Experience</span>
        <span className="mt-0.5 flex items-center gap-1.5 truncate text-[10.5px] font-semibold leading-tight text-foreground-800" title={experience}>
          <i className="ri-briefcase-line text-primary-700 flex-shrink-0" />
          {experience}
        </span>
      </div>
      <div className="flex min-w-[min(100%,6rem)] flex-[1.3] flex-col justify-between rounded-lg border border-background-200 bg-background-100/75 px-2.5 py-2">
        <span className="block text-[8px] font-semibold uppercase tracking-[0.1em] text-foreground-500">Industry</span>
        <span className="mt-0.5 flex items-center gap-1.5 truncate text-[10.5px] font-semibold leading-tight text-foreground-800" title={industryLabel(listing)}>
          <i className="ri-building-line text-primary-700 flex-shrink-0" />
          {industryLabel(listing)}
        </span>
      </div>
    </div>
  );
}

function Cover({ listing, view = "grid" }) {
  const [naturalRatio, setNaturalRatio] = useState(null);
  const [imageFailed, setImageFailed] = useState(false);
  const image = imageFailed ? "" : listing.image;
  const listView = view === "list";
  const recentView = view === "recent";
  const frameSize = listView ? "h-52 sm:h-full" : recentView ? "aspect-[16/9]" : "aspect-[4/3]";
  const requestedFit = recentView ? "contain" : normalizeImageFit(listing.coverFit, "smart");
  const wideGridImage = view === "grid" && requestedFit === "smart" && naturalRatio > 4 / 3;
  const showFullImage = wideGridImage || resolveSmartImageFit(requestedFit, naturalRatio) === "contain";
  const imageAlt = `${listing.title} — ${industryLabel(listing)}`;

  useEffect(() => {
    setImageFailed(false);
    setNaturalRatio(null);
  }, [listing.image]);

  return (
    <div className={`relative flex-shrink-0 overflow-hidden rounded-[1.15rem] ${listView ? "m-2 sm:w-64" : "m-2 mb-0"}`}>
      <div className={`w-full overflow-hidden bg-background-100 ${frameSize}`}>
        {image && showFullImage ? (
          <div className="relative h-full w-full overflow-hidden bg-background-100">
            <img
              aria-hidden="true"
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl"
              src={image}
            />
            <div className="absolute inset-0 bg-background-50/20" aria-hidden="true" />
            <img
              loading="lazy"
              decoding="async"
              alt={`${listing.title} — ${industryLabel(listing)}`}
              title={`${listing.title} — ${industryLabel(listing)}`}
              className="listing-cover-media relative z-[1] h-full w-full object-contain"
              src={image}
              srcSet={listing.coverPhotoSrcSet || undefined}
              sizes={listView ? "256px" : "(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 100vw"}
              width={listing.coverPhotoWidth || undefined}
              height={listing.coverPhotoHeight || undefined}
              onLoad={(event) => {
                const image = event.currentTarget;
                setNaturalRatio(image.naturalWidth / image.naturalHeight);
              }}
              onError={() => setImageFailed(true)}
            />
          </div>
        ) : image ? (
          <img
            loading="lazy"
            decoding="async"
            alt={imageAlt}
            title={`${imageAlt}. Open the profile to view the original image.`}
            className="listing-cover-media h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.025]"
            src={image}
            srcSet={listing.coverPhotoSrcSet || undefined}
            sizes={listView ? "256px" : "(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 100vw"}
            width={listing.coverPhotoWidth || undefined}
            height={listing.coverPhotoHeight || undefined}
            style={imageCropStyle(listing.coverPosition || "center", listing.coverZoom, "cover")}
            onLoad={(event) => {
              const image = event.currentTarget;
              setNaturalRatio(image.naturalWidth / image.naturalHeight);
            }}
            onError={() => setImageFailed(true)}
          />
        ) : (
          <DefaultListingCover title={listing.title} compact />
        )}
      </div>
      <div className="absolute inset-0 z-10 bg-gradient-to-t from-foreground-950/40 via-transparent to-foreground-950/5 pointer-events-none" />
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
            <ListingIdentity listing={listing} recent />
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

  if (view === "list") {
    return (
      <article className={`content-auto-card @container group relative isolate rounded-[1.5rem] border border-background-200/90 bg-background-50 shadow-[0_10px_34px_rgba(37,30,20,0.07)] transition-all duration-300 before:absolute before:inset-x-6 before:top-0 before:z-20 before:h-[3px] before:rounded-b-full before:bg-gradient-to-r before:from-primary-500 before:via-primary-300 before:to-accent-400 hover:-translate-y-1.5 hover:border-primary-200 hover:shadow-[0_24px_60px_rgba(31,112,78,0.16)] ${className}`}>
        <div className="flex flex-col sm:flex-row">
          <Cover listing={listing} view="list" />
          <div className="flex min-w-0 flex-1 flex-col p-5">
            <div className="flex items-start gap-4">
              <div className="flex-1 min-w-0"><ListingIdentity listing={listing} compact /></div>
              {matchScore !== undefined && (
                <div className="flex-shrink-0 text-right rounded-xl bg-primary-50 border border-primary-100 px-3 py-2">
                  <div className="text-lg font-heading font-semibold text-primary-700 leading-none">{matchScore}%</div>
                  <div className="text-[9px] text-primary-700 font-label uppercase tracking-wide mt-1">Match</div>
                </div>
              )}
            </div>
            {description && <p className="text-sm text-foreground-600 leading-relaxed mt-3 line-clamp-2 max-w-3xl">{description}</p>}
            <ListingHighlights listing={listing} />
            <ListingFooter listing={listing} showNetwork={showNetwork} listView />
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className={`content-auto-card @container group relative isolate flex flex-col rounded-[1.5rem] border border-background-200/90 bg-background-50 shadow-[0_10px_34px_rgba(37,30,20,0.07)] transition-all duration-300 before:absolute before:inset-x-6 before:top-0 before:z-20 before:h-[3px] before:rounded-b-full before:bg-gradient-to-r before:from-primary-500 before:via-primary-300 before:to-accent-400 hover:-translate-y-1.5 hover:border-primary-200 hover:shadow-[0_24px_60px_rgba(31,112,78,0.16)] ${className}`}>
      <div className="flex h-full flex-col">
        <Cover listing={listing} />
        <div className="flex min-w-0 flex-1 flex-col p-3.5">
          <ListingIdentity listing={listing} alignGridRows />
          <p
            data-testid="listing-description-row"
            className="mt-2 h-8 line-clamp-2 text-xs leading-snug text-foreground-600"
          >
            {description || "\u00a0"}
          </p>
          <ListingHighlights listing={listing} />
          <div data-testid="listing-booking-row" className="my-2 flex min-h-7 items-start">
            {listing.bookingEnabled && <BookingSignal listing={listing} />}
          </div>
          <ListingFooter listing={listing} showNetwork={showNetwork} />
        </div>
      </div>
    </article>
  );
}
