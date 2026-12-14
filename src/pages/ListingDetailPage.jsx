import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { useAsync } from "../hooks/useAsync";
import { getListingBySlug, getListings, getMyListings } from "../data/repository";
import { useAuth } from "../hooks/useAuth";
import { getStoredToken } from "../lib/apiClient";
import { Spinner, ErrorState } from "../components/ui/States";
import ListingProfile from "../components/ListingProfile";
import { ListingQuickEditNotice } from "../components/ListingQuickEditLinks";
import { rememberRecentlyViewed } from "../lib/recentlyViewed";

const genericAmenities = ["Free Wi-Fi", "Wheelchair accessible", "Parking"];
const genericHours = ["Mon–Sat 9:00 AM – 6:00 PM", "Sun Closed"];

export default function ListingDetailPage() {
  const { slug } = useParams();
  const { isAuthenticated } = useAuth();
  const ownerSession = isAuthenticated ? getStoredToken() : null;

  const {
    data: full,
    loading: loadingFull,
    error: errorFull,
    reload,
  } = useAsync(() => getListingBySlug(slug), [slug]);
  const { data: allListings, loading: loadingList } = useAsync(() => getListings(), []);
  const { data: ownership } = useAsync(async () => {
    if (!ownerSession) return null;
    return { session: ownerSession, listings: await getMyListings() };
  }, [ownerSession]);
  const canQuickEdit = Boolean(
    ownerSession && ownership?.session === ownerSession && full?.id && full.slug === slug &&
    Array.isArray(ownership.listings) && ownership.listings.some((listing) =>
      listing.status === "publish" && listing.slug === slug && String(listing.id) === String(full.id),
    ),
  );

  const loading = loadingFull || loadingList;
  const summary = allListings?.find((l) => l.slug === slug) || null;

  useEffect(() => {
    const listing = full || summary;
    if (!listing) return;
    rememberRecentlyViewed({
      type: "listing",
      id: listing.id,
      slug: listing.slug || slug,
      title: listing.title,
      image: listing.image || listing.coverPhoto || listing.gallery?.[0]?.src || "",
      coverFit: listing.coverFit || "smart",
      coverPosition: listing.coverPosition || "center",
      coverZoom: listing.coverZoom || 1,
      badge: listing.badge || "Free",
      isFeatured: Boolean(listing.isFeatured),
      verified: Boolean(listing.verified),
      category: listing.category || "",
      categorySlug: listing.categorySlug || "",
      categoryPath: listing.categoryPath || "",
      parentCategorySlug: listing.parentCategorySlug || "",
      parentCategoryLabel: listing.parentCategoryLabel || "",
      industrySlug: listing.industrySlug || "",
      industryLabel: listing.industryLabel || "",
      price: listing.price || "—",
      location: listing.location || "",
      description: listing.description || "",
      yearsExperience: listing.yearsExperience ?? "",
      rating: listing.rating || "0",
      reviewCount: listing.reviewCount ?? (Array.isArray(listing.reviews) ? listing.reviews.length : listing.reviews || "0"),
      bookingEnabled: Boolean(listing.bookingEnabled),
      bookingType: listing.bookingType || "appointment",
      bookingPriceCents: listing.bookingPriceCents || 0,
      bookingRentalRateUnit: listing.bookingRentalRateUnit || "",
      bookingDurationMinutes: listing.bookingDurationMinutes || 30,
    });
  }, [full, slug, summary]);

  if (loading) {
    return <Spinner className="pt-16 md:pt-20 min-h-[60vh]" />;
  }

  if (errorFull) {
    return (
      <div className="pt-16 md:pt-20">
        <ErrorState message="Couldn't load this listing." onRetry={reload} />
      </div>
    );
  }

  if (!full && !summary) {
    return (
      <div className="pt-16 md:pt-20 px-4 md:px-8 lg:px-12 py-24 text-center">
        <h1 className="font-heading text-2xl text-foreground-950 mb-2">Listing not found</h1>
        <p className="text-sm text-foreground-600 mb-6">
          We couldn't find a listing at this address.
        </p>
        <Link
          to="/listings"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-primary-500 text-background-50 text-sm font-semibold hover:bg-primary-600"
        >
          Back to directory
          <i className="ri-arrow-right-line" />
        </Link>
      </div>
    );
  }

  // Build a display model, using rich `full` data where available and
  // falling back to the directory summary otherwise.
  const data = full || {
    slug: summary.slug,
    title: summary.title,
    category: summary.category,
    categoryPath: "",
    categoryLabel: summary.category.split(" · ")[0],
    badge: summary.badge,
    badgeIcon: summary.badgeIcon,
    verified: summary.verified,
    rating: summary.rating,
    reviewCount: summary.reviews.replace(/[()]/g, ""),
    location: summary.location,
    price: summary.price,
    description: `${summary.title} is part of the Connect767 directory. Full profile details for this business haven't been added yet — check back soon, or contact them directly.`,
    tags: [],
    amenities: genericAmenities,
    hours: genericHours,
    gallery: [{ alt: summary.title, src: summary.image }],
    reviews: [],
    contact: null,
    mapEmbedUrl: null,
    logo: "",
  };

  return (
    <div className="pt-16 md:pt-20">
      <ListingQuickEditNotice className="mx-4 mb-3 md:mx-8 lg:mx-12" />
      <ListingProfile data={data} canQuickEdit={canQuickEdit} />
    </div>
  );
}
