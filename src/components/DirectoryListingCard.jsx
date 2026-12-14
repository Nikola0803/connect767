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

function industryLabel(listing) {
  const known = findIndustry(listing.industrySlug || listing.categorySlug);
  const legacyLabel = listing.category?.includes("·")
    ? listing.category.split("·").slice(1).join("·").trim()
    : "";
  return (
    listing.industryLabel ||
    known?.label ||
    legacyLabel ||
    listing.parentCategoryLabel ||
    getCategoryLabel(listing.parentCategorySlug) ||
    getCategoryLabel(listing.categoryPath) ||
    getCategoryLabel(listing.categorySlug) ||
    listing.category ||
    "Other"
  );
}

function experienceLabel(value) {
  const years = String(value ?? "").trim().replace(/\s*(?:years?|yrs?)\.?$/i, "");
  if (!years || !/^\d+$/.test(years)) return "";
  return Number(years) === 1 ? "1 yr experience" : `${years} yrs’ experience`;
}

function BookingSignal({ listing }) {
  if (!listing.bookingEnabled) return null;

  const paid = Number(listing.bookingPriceCents) > 0;
  const rental = isRentalBookingType(listing.bookingType);
  const duration = `${listing.bookingDurationMinutes || 30} min`;
  const price = paid ? formatUsdCents(listing.bookingPriceCents, { decimals: 0 }) : "Free";
  const unit = rental && normalizeRentalRateUnit(listing.bookingRentalRateUnit, listing.bookingType);
  return (
    <span className="mb-4 inline-flex max-w-full items-center gap-[7px] self-start rounded-lg bg-[#e9f7ee] px-[11px] py-[7px] text-[12.5px] font-semibold leading-4 tracking-[-0.012em] text-[#01683f]">
      <i className="ri-calendar-check-line text-base leading-none" aria-hidden="true" />
      {paid || rental ? (
        <span>Book · {price}{rental ? ` / ${unit}` : ` · ${duration}`}</span>
      ) : (
        <>
          <span>Free booking</span>
          <span className="size-[3px] rounded-full bg-[#3d936d]" aria-hidden="true" />
          <span className="font-medium">{duration}</span>
        </>
      )}
    </span>
  );
}

function RatingSignal({ listing }) {
  const reviews = listing.reviewCount ?? listing.reviews;
  const count = Array.isArray(reviews) ? reviews.length : Number(String(reviews ?? "").replace(/\D/g, ""));
  if (!count) {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-[#53635e]">
        <i className="ri-sparkling-line text-base text-accent-500 @max-[3.25rem]/score:hidden" aria-hidden="true" />
        <span>New<span className="@max-[5.625rem]/score:sr-only"> listing</span></span>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <span className="inline-flex items-center gap-1 text-sm font-semibold text-foreground-950">
        <i className="ri-star-fill text-accent-500" aria-hidden="true" />
        {listing.rating}
      </span>
      <span className="text-xs text-foreground-500 @max-[4.5rem]/score:sr-only">
        <span className="@max-[7.5rem]/score:sr-only">{count} {count === 1 ? "review" : "reviews"}</span>
        <span className="@min-[7.5rem]/score:hidden" aria-hidden="true">({count})</span>
      </span>
    </span>
  );
}

function ListingFooter({ listing, showNetwork }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-y-2 border-t border-[#e7ebe7] pt-[15px]">
      <div className="@container/score flex min-w-0 items-center">
        <RatingSignal listing={listing} />
      </div>
      {showNetwork && <ProfileNetworkActions profile={listing} directoryCard />}
      {/* Stretch the profile link across the card, keeping Follow independently clickable. */}
      <Link
        to={`/listings/${listing.slug}`}
        aria-label={`View profile for ${listing.title}`}
        className="col-start-3 inline-flex min-h-[35px] items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#005b39] px-3.5 text-[13px] font-semibold tracking-[-0.02em] text-white transition-colors after:absolute after:inset-0 after:z-20 after:rounded-[22px] hover:bg-[#003f29] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700 @max-[23rem]:px-2.5 @max-[21rem]:text-xs"
      >
        View profile <i aria-hidden="true" className="ri-arrow-right-line text-[15px] @max-[19.5rem]:hidden" />
      </Link>
    </div>
  );
}

function ListingIdentity({ listing, label, listView, matchScore }) {
  const experience = experienceLabel(listing.yearsExperience);
  return (
    <>
      <div className="flex min-h-[22px] items-center gap-3">
        <p className="flex flex-1 items-center gap-2 text-[10.5px] font-bold uppercase leading-snug tracking-[0.11em] text-[#006941]">
          <span className="size-1.5 shrink-0 rounded-full bg-[#e76642]" aria-hidden="true" />
          {label}
        </p>
        {listing.price && listing.price !== "—" && (
          <span className="inline-flex min-h-[22px] min-w-[25px] items-center justify-center rounded-[7px] bg-[#f3f5f1] px-[7px] text-xs font-semibold text-[#193e31]" title="Price level">
            {listing.price}
          </span>
        )}
        {listView && matchScore !== undefined && (
          <span className="rounded-lg bg-primary-50 px-2 py-1 text-xs font-semibold text-primary-800">{matchScore}% Match</span>
        )}
      </div>
      <h3 className={`mt-1.5 mb-3 text-balance font-body! text-[1.35rem] font-extrabold leading-[1.24] tracking-[-0.037em]! text-[#102920] @max-[23rem]:text-xl @max-[21rem]:text-[19px] ${listView ? "" : "min-h-[2lh]"}`}>
        {listing.title}
        {listing.verified && (
          <i className="ri-verified-badge-fill ml-1.5 align-[-1px] text-[17px] leading-none text-[#007651]" title="Verified profile" aria-label="Verified profile" role="img" />
        )}
      </h3>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-[7px] text-[12.75px] leading-[1.45] tracking-[-0.012em] text-[#53635e] @max-[21rem]:gap-x-2.5 @max-[21rem]:text-xs">
        <span className="inline-flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
          <i className="ri-map-pin-line text-base leading-none text-[#6d8078]" aria-hidden="true" />
          {listing.location || "Location available on profile"}
        </span>
        {experience && (
          <span className="inline-flex items-center gap-1.5">
            <i className="ri-briefcase-line text-base leading-none text-[#6d8078]" aria-hidden="true" />
            {experience}
          </span>
        )}
      </div>
    </>
  );
}

function Cover({ listing, label, listView = false, forceContain = false }) {
  const [naturalRatio, setNaturalRatio] = useState(null);
  const [imageFailed, setImageFailed] = useState(false);
  const image = imageFailed ? "" : listing.image;
  const requestedFit = forceContain ? "contain" : normalizeImageFit(listing.coverFit, "smart");
  const resolvedFit = resolveSmartImageFit(requestedFit, naturalRatio);
  const showFullImage = resolvedFit === "contain";
  const imageAlt = `${listing.title} — ${label}`;

  useEffect(() => {
    setImageFailed(false);
    setNaturalRatio(null);
  }, [listing.image]);

  return (
    <div className={`relative m-2 mb-0 shrink-0 overflow-hidden rounded-[1.15rem] [&_img]:h-full! ${listView ? "md:mb-2 md:w-64" : ""}`}>
      <div className={`aspect-[16/9] w-full overflow-hidden bg-background-100 ${listView ? "md:absolute md:inset-0 md:aspect-auto" : ""}`}>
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
              alt={imageAlt}
              title={imageAlt}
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
      <TierBadge tier={listing.badge} featured={listing.isFeatured} className="absolute left-3 top-3 z-20 [&_.bg-primary-500]:bg-[#005636]" />
    </div>
  );
}

export default function DirectoryListingCard({
  listing,
  view = "grid",
  matchScore,
  className = "",
  recent = false,
  showNetwork = false,
}) {
  const listView = view === "list";
  const label = industryLabel(listing);
  return (
    <article
      data-testid={recent ? "recent-listing-card" : undefined}
      className={`content-auto-card @container group relative isolate flex flex-col rounded-[22px] border border-[#1c452718] bg-white font-label shadow-[0_2px_4px_rgb(31_55_40/3%),0_12px_38px_-18px_rgb(28_64_45/20%)] transition-[box-shadow,border-color] hover:border-primary-200 hover:shadow-lg ${listView ? "md:flex-row" : ""} ${className}`}
    >
      <Cover listing={listing} label={label} listView={listView} forceContain={recent} />
      <div className="flex min-w-0 flex-1 flex-col px-5 pt-4 pb-[17px] @max-[23rem]:px-4 @max-[21rem]:px-3.5 @max-[18.5rem]:px-3">
        <ListingIdentity listing={listing} label={label} listView={listView} matchScore={matchScore} />
        <div className="mt-auto flex flex-col pt-[15px]">
          <BookingSignal listing={listing} />
          <ListingFooter listing={listing} showNetwork={showNetwork} />
        </div>
      </div>
    </article>
  );
}
