import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useAsync } from "../hooks/useAsync";
import {
  deleteRejectedBooking,
  deleteRejectedBookings,
  getMyBookings,
  getMyListings,
  requestBookingCashout,
  setBookingArchived,
  setBookingStatus,
} from "../data/repository";
import { getBookingNotificationConfig } from "../data/customerBookings";
import { isLiveApi } from "../lib/config";
import { notifyListingPublished } from "../lib/requestCache";
import { getStoredUser } from "../lib/apiClient";
import { getListingDrafts, mergeListingDrafts, savedListingDrafts } from "../lib/listingDrafts";
import { bookingRateUnit, isRentalBookingType } from "../lib/bookingTypes";
import TierBadge from "../components/ui/TierBadge";
import { ListingQuickEditNotice, listingQuickEditActions, listingQuickEditPath } from "../components/ListingQuickEditLinks";
import { CardSkeleton, ErrorState } from "../components/ui/States";
import VendorProductsPanel from "../components/dashboard/VendorProductsPanel";
import AccountOverview from "../components/dashboard/AccountOverview";
import AccountOrderHistory from "../components/dashboard/AccountOrderHistory";
import BookingOwnerActions from "../components/dashboard/BookingOwnerActions";
import BookingOwnerNotifications, { BookingOwnerNotificationDetails } from "../components/dashboard/BookingOwnerNotifications";
import BookingAlertsInbox from "../components/booking/BookingAlertsInbox";
import BookingCalendarActions from "../components/booking/BookingCalendarActions";
import { decodeEntities } from "../lib/mappers";
import { DASHBOARD_FRAME_ACCENT, DASHBOARD_OVERVIEW_HEADING, DASHBOARD_OVERVIEW_SURFACE } from "../components/dashboard/dashboardStyles";

const listingActionClass = "inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-center text-[13px] font-semibold leading-tight transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700 @min-[56rem]/seller-listings:px-2.5 @min-[56rem]/seller-listings:text-sm";
const emptyBookings = [];

const statusMeta = {
  publish: { label: "Live", className: "bg-primary-100 text-primary-800" },
  publishing: { label: "Publishing", className: "bg-primary-100 text-primary-800" },
  pending: { label: "Awaiting review", className: "bg-accent-100 text-accent-900" },
  draft: { label: "Draft", className: "bg-background-200 text-foreground-700" },
};

const sellerCenterPreviewListing = {
  id: "seller-center-preview",
  title: "James Local Fruits",
  slug: "james-local-fruits",
  status: "publish",
  tier: "free",
  category: "Catering, Eat & Drink",
  location: "Roseau, Dominica",
  rating: 5,
  reviewCount: 3,
  viewUrl: "/listings/james-local-fruits",
  payoutConfigured: true,
  storefrontConfigured: true,
  sellProducts: true,
  bookingEnabled: false,
};

const previewDrafts = [
  { id: "studio", title: "Roseau Design Studio", href: "/listings/submit?previewStep=3", completed: 2, total: 4, remaining: ["Contact & photos", "Review & publish"] },
  { id: "farm", title: "Island Harvest Farm", href: "/listings/submit?previewStep=2", completed: 1, total: 4, remaining: ["Listing details", "Contact & photos", "Review & publish"] },
];

export default function DashboardPage() {
  const { isAuthenticated, email } = useAuth();
  const draftOwner = isAuthenticated ? String(getStoredUser()?.id || "") : "";
  const { hash: routeHash, state: routeState } = useLocation();
  const [activeHash, setActiveHash] = useState(() => window.location.hash);
  const bookingsSelected = activeHash === "#bookings-rentals";
  const [searchParams] = useSearchParams();
  const isDesignPreview = import.meta.env.DEV && searchParams.get("designPreview") === "1";
  const { data: listingResponse, loading, error, reload } = useAsync(
    () => isAuthenticated ? getMyListings().then((listings) => ({ owner: draftOwner, email, listings })) : Promise.resolve(null), [isAuthenticated, draftOwner, email],
  );
  const loadedListings = listingResponse?.owner === draftOwner && listingResponse?.email === email ? listingResponse?.listings || [] : [];
  const { data: localDraftResponse, loading: localDraftsLoading } = useAsync(
    () => getListingDrafts(draftOwner).catch(() => []).then((drafts) => ({ owner: draftOwner, drafts })), [draftOwner],
  );
  const {
    data: loadedBookings,
    loading: bookingsLoading,
    error: bookingsError,
    reload: reloadBookings,
  } = useAsync(
    () => isAuthenticated && !isDesignPreview ? getMyBookings() : Promise.resolve(emptyBookings),
    [isAuthenticated, isDesignPreview, email],
  );
  const bookings = loadedBookings || emptyBookings;
  const storefrontPreviewEnabled = searchParams.get("storefrontPreview") !== "0";
  const bookingPreviewEnabled = searchParams.get("bookingPreview") === "1";
  const listings = useMemo(
    () => isDesignPreview
      ? [{
          ...sellerCenterPreviewListing,
          sellProducts: storefrontPreviewEnabled,
          bookingEnabled: bookingPreviewEnabled,
        }]
      : loadedListings,
    [bookingPreviewEnabled, isDesignPreview, loadedListings, storefrontPreviewEnabled],
  );
  // Follow only queued publications, without polling every dashboard or
  // hiding an already loaded list during a background status check.
  const publishing = listings.filter((item) => item.publicationPending).map((item) => item.id).join(",");
  useEffect(() => {
    if (!publishing || !isAuthenticated) return;
    const ids = new Set(publishing.split(","));
    const delays = [20000, 70000, 320000];
    let active = true;
    let timer;
    const check = async () => {
      if (!active || String(getStoredUser()?.id) !== draftOwner) return;
      try {
        const current = await getMyListings();
        if (!active || String(getStoredUser()?.id) !== draftOwner) return;
        const finished = current.filter((item) => ids.has(String(item.id)) && !item.publicationPending);
        if (finished.length) {
          notifyListingPublished(finished.find((item) => item.status === "publish"));
          reload();
          return;
        }
      } catch {
        // Keep the last confirmed status if the connection drops.
      }
      if (active && delays.length) timer = window.setTimeout(check, delays.shift());
    };
    timer = window.setTimeout(check, delays.shift());
    return () => { active = false; window.clearTimeout(timer); };
  }, [publishing, draftOwner, isAuthenticated, reload]);
  const localDrafts = localDraftResponse?.owner === draftOwner ? localDraftResponse.drafts : [];
  const serverDrafts = savedListingDrafts(listings);
  const drafts = isDesignPreview && searchParams.get("draftPreview") === "1"
    ? previewDrafts
    : mergeListingDrafts(localDrafts, listings);
  const serverDraftIds = new Set(serverDrafts.map((draft) => draft.listingId));
  const listedProfiles = listings.filter((listing) => !serverDraftIds.has(listing.id));
  const draftsReady = isDesignPreview || (!loading && !localDraftsLoading);
  const storefrontListings = listings?.filter((listing) => listing?.sellProducts === true) || [];
  const bookingListings = listings?.filter((listing) => listing?.bookingEnabled === true) || [];
  const planListings = listings?.filter((listing) => listing?.slug && !listing.publicationPending) || [];
  const showSellerWorkspace = storefrontListings.length > 0;
  const showScheduling = bookingListings.length > 0;
  const showBookingHistory = showScheduling || bookings.length > 0 || Boolean(bookingsError);
  const loadNotificationConfig = isAuthenticated && !isDesignPreview && (showScheduling || bookings.length > 0);
  const { data: notificationConfig } = useAsync(
    () => loadNotificationConfig ? getBookingNotificationConfig() : Promise.resolve(null),
    [loadNotificationConfig, email],
  );
  const productListingId = searchParams.get("products") || "";
  const storefrontListingId = searchParams.get("storefront") || "";
  const linkedBookingId = searchParams.get("booking") || "";
  const [bookingBusy, setBookingBusy] = useState(null);
  const [bookingError, setBookingError] = useState(null);
  const [selectedBookingIds, setSelectedBookingIds] = useState([]);
  const [bulkDeleteBusy, setBulkDeleteBusy] = useState(false);
  const [bookingView, setBookingView] = useState("current");
  const [bookingNotice, setBookingNotice] = useState("");
  const archiveSupported = bookings.some(
    (booking) => typeof booking.archived === "boolean" && typeof booking.canArchive === "boolean",
  );
  const archivedCount = bookings.filter((booking) => booking.archived === true).length;
  const viewingArchivedBookings = archiveSupported && bookingView === "archived";
  const viewingUpcomingBookings = Boolean(notificationConfig) && bookingView === "upcoming";
  const now = Date.now();
  const visibleBookings = bookings.filter((booking) => {
    if ((booking.archived === true) !== viewingArchivedBookings) return false;
    return !viewingUpcomingBookings || (booking.status === "confirmed" && Date.parse(booking.startUtc) > now);
  });
  const linkedBookingVisible = visibleBookings.some(({ id }) => String(id) === linkedBookingId);
  const deletableRejectedBookings = useMemo(
    () => bookings.filter(
      (booking) => booking.archived !== true && booking.status === "declined" && booking.paymentStatus !== "paid",
    ),
    [bookings],
  );
  const allRejectedSelected = deletableRejectedBookings.length > 0
    && deletableRejectedBookings.every((booking) => selectedBookingIds.includes(booking.id));

  useEffect(() => {
    const updateActiveHash = () => setActiveHash(window.location.hash);
    window.addEventListener("hashchange", updateActiveHash);
    return () => window.removeEventListener("hashchange", updateActiveHash);
  }, []);

  useEffect(() => {
    setActiveHash(routeHash);
  }, [routeHash]);

  useEffect(() => {
    if (!activeHash) return;
    const bookingCard = activeHash === "#bookings-rentals" && linkedBookingVisible
      ? document.getElementById(`booking-${linkedBookingId}`)
      : null;
    (bookingCard || document.getElementById(activeHash.slice(1)))?.scrollIntoView?.({ block: "start" });
  }, [activeHash, loading, showBookingHistory, isDesignPreview, linkedBookingId, linkedBookingVisible, bookingsLoading]);

  useEffect(() => {
    if (activeHash === "#bookings-rentals" && /^[1-9]\d{0,17}$/.test(linkedBookingId)) {
      const linkedBooking = bookings.find(({ id }) => String(id) === linkedBookingId);
      if (linkedBooking) setBookingView(linkedBooking.archived ? "archived" : "current");
    }
  }, [activeHash, linkedBookingId, bookings]);

  useEffect(() => {
    if (!productListingId || !listings?.length) return;
    document.getElementById("products-services")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [productListingId, listings]);

  useEffect(() => {
    if (!storefrontListingId || !listings?.length) return;
    document.getElementById("store-settings")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [storefrontListingId, listings]);

  const changeBookingStatus = async (booking, status) => {
    setBookingBusy(booking.id);
    setBookingError(null);
    setBookingNotice("");
    try {
      await setBookingStatus(booking.id, status);
      reloadBookings();
    } catch (err) {
      setBookingError(err.message || "Couldn't update this booking.");
    } finally {
      setBookingBusy(null);
    }
  };

  const updateBookingArchive = async (booking, archived) => {
    setBookingBusy(booking.id);
    setBookingError(null);
    setBookingNotice("");
    try {
      await setBookingArchived(booking.id, archived);
      reloadBookings();
      setBookingNotice(archived ? "Booking moved to Archived." : "Booking restored to Current bookings.");
    } catch (err) {
      setBookingError(err.message || (archived ? "Couldn't archive this booking." : "Couldn't restore this booking."));
    } finally {
      setBookingBusy(null);
    }
  };

  const deleteBooking = async (booking) => {
    const confirmed = window.confirm(
      `Delete the rejected booking from ${booking.name || "this customer"}? This will remove it from your dashboard.`,
    );
    if (!confirmed) return;

    setBookingBusy(booking.id);
    setBookingError(null);
    try {
      await deleteRejectedBooking(booking.id);
      setSelectedBookingIds((ids) => ids.filter((id) => id !== booking.id));
      await reloadBookings();
    } catch (err) {
      setBookingError(err.message || "Couldn't delete this rejected booking.");
    } finally {
      setBookingBusy(null);
    }
  };

  const toggleBookingSelection = (bookingId) => {
    setSelectedBookingIds((ids) => ids.includes(bookingId)
      ? ids.filter((id) => id !== bookingId)
      : [...ids, bookingId]);
  };

  const toggleAllRejectedBookings = () => {
    setSelectedBookingIds(allRejectedSelected
      ? []
      : deletableRejectedBookings.map((booking) => booking.id));
  };

  const deleteSelectedBookings = async () => {
    const selected = deletableRejectedBookings.filter((booking) => selectedBookingIds.includes(booking.id));
    if (selected.length === 0) return;

    const confirmed = window.confirm(
      `Delete ${selected.length} rejected booking${selected.length === 1 ? "" : "s"}? They will be removed from your dashboard.`,
    );
    if (!confirmed) return;

    setBulkDeleteBusy(true);
    setBookingError(null);
    try {
      await deleteRejectedBookings(selected.map((booking) => booking.id));
      setSelectedBookingIds([]);
      await reloadBookings();
    } catch (err) {
      await reloadBookings();
      setSelectedBookingIds([]);
      setBookingError(err.message || "Couldn't delete the selected rejected bookings.");
    } finally {
      setBulkDeleteBusy(false);
    }
  };

  const cashOutBooking = async (booking) => {
    setBookingBusy(booking.id);
    setBookingError(null);
    try {
      await requestBookingCashout(booking.id);
      reloadBookings();
    } catch (err) {
      setBookingError(err.message || "Couldn't request this payout.");
    } finally {
      setBookingBusy(null);
    }
  };

  if (!isAuthenticated && !isDesignPreview) {
    return <Navigate to="/auth/login" state={{ from: "/dashboard" }} replace />;
  }

  return (
    <div id="dashboard-overview" className="min-h-screen scroll-mt-20 bg-background-50 px-3 pb-8 pt-16 sm:px-6 md:pt-20">
      <div className={`mx-auto mt-4 grid max-w-7xl gap-5 p-3 sm:p-5 md:mt-6 md:grid-cols-[12rem_minmax(0,1fr)] md:gap-8 md:p-7 ${DASHBOARD_OVERVIEW_SURFACE} ${DASHBOARD_FRAME_ACCENT}`}>
        <AccountOverview showStorefront={showSellerWorkspace} activeHash={activeHash} />
        <div className="min-w-0 space-y-8">
          <div className="space-y-8" hidden={bookingsSelected}>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <h1 id="dashboard-title" className="font-heading text-3xl font-semibold leading-tight text-foreground-950 md:text-4xl">Dashboard</h1>
            {!draftsReady ? (
              <span role="status" className="text-sm text-foreground-600">Checking for drafts…</span>
            ) : drafts.length > 1 ? (
              <a href="#listing-drafts" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800">
                <i className="ri-edit-line text-lg" aria-hidden="true" /> Resume My Listing
              </a>
            ) : (
              <Link to={drafts[0]?.href || "/listings/submit"} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800">
                <i className={`${drafts.length ? "ri-edit-line" : "ri-add-line"} text-lg`} aria-hidden="true" />
                {drafts.length ? "Resume My Listing" : "Create Your Listing"}
              </Link>
            )}
          </div>
          {routeState?.listingDraftSavedOnDevice && (
            <p role="status" className="text-sm text-foreground-700">
              Draft saved on this device. Account sync failed. Resume the draft to try again.
            </p>
          )}
          {drafts.length > 0 && (
            <section id="listing-drafts" className="scroll-mt-24" aria-labelledby="listing-drafts-heading">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 id="listing-drafts-heading" className={DASHBOARD_OVERVIEW_HEADING}>Unfinished listings</h2>
                <Link to="/listings/submit" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-800 underline underline-offset-4">Create Your Listing</Link>
              </div>
              <ul className="grid gap-3 lg:grid-cols-2">
                {drafts.map((draft) => (
                  <li key={draft.id} className={`flex min-w-0 flex-col gap-3 p-4 ${DASHBOARD_OVERVIEW_SURFACE}`}>
                    <h3 className="break-words text-base font-bold text-foreground-950">{draft.title}</h3>
                    <div>
                      <progress aria-label={`${draft.title} completion`} max={draft.total} value={draft.completed} className="h-2 w-full appearance-none overflow-hidden rounded-full bg-background-200 [&::-moz-progress-bar]:bg-primary-700 [&::-webkit-progress-bar]:bg-background-200 [&::-webkit-progress-value]:bg-primary-700" />
                      <p className="mt-1 text-xs font-semibold text-foreground-700">{draft.completed} of {draft.total} steps complete</p>
                    </div>
                    <p className="text-sm text-foreground-600">Remaining: {draft.remaining.join(" · ")}</p>
                    <Link to={draft.href} aria-label={`Resume ${draft.title}`} className="mt-auto inline-flex min-h-11 items-center gap-2 self-start rounded-md border border-primary-300 bg-primary-100 px-3 text-sm font-semibold text-primary-900 hover:bg-primary-200">
                      Resume listing <i className="ri-arrow-right-line" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!isLiveApi && !isDesignPreview && (
            <div className="mb-6 px-3.5 py-2.5 rounded-lg bg-secondary-100 border border-secondary-200 text-xs text-secondary-900 flex items-start gap-2">
              <i className="ri-flask-line mt-0.5 flex-shrink-0" />
              <span>
                Demo mode — no backend connected, so there's nothing to show here yet. Listings
                you submit only exist for real once{" "}
                <code className="font-mono">VITE_WP_BASE_URL</code> is set.
              </span>
            </div>
          )}

          {loading && !isDesignPreview && <CardSkeleton count={3} className="space-y-3" />}

          {error && !isDesignPreview && <ErrorState message="Couldn't load your listings." onRetry={reload} />}

          <section id="my-listings" className="@container/seller-listings scroll-mt-24" aria-labelledby="my-listings-heading">
            <h2 id="my-listings-heading" className={`mb-3 ${DASHBOARD_OVERVIEW_HEADING}`}>Your listings</h2>
            <ListingQuickEditNotice className="mb-3" />

            {(isDesignPreview || (!loading && !error)) && listedProfiles.length === 0 && drafts.length === 0 && (
              <div className={`p-4 ${DASHBOARD_OVERVIEW_SURFACE}`}>
                <h3 className="font-body font-semibold text-foreground-950">No listings yet</h3>
                <p className="mt-1 text-sm text-foreground-600">See your listings and their publication status here.</p>
              </div>
            )}

            {(isDesignPreview || (!loading && !error)) && listedProfiles.length > 0 && (
              <ul className={`divide-y divide-background-200 ${DASHBOARD_OVERVIEW_SURFACE}`}>
                {listedProfiles.map((item) => {
                  const status = item.publicationPending ? statusMeta.publishing : statusMeta[item.status] || statusMeta.draft;
                  const listingPath = `/listings/${item.slug}`;
                  const quickEdits = item.status === "publish" && item.slug
                    ? listingQuickEditActions.map(({ section, title, icon }) => ({
                        title, icon, to: listingQuickEditPath(item.slug, section, "seller"),
                      }))
                    : [];
                  const actions = [
                    { title: "Edit listing", icon: "ri-edit-line", to: `${listingPath}/edit` },
                    ...(item.viewUrl ? [{ title: "View listing", icon: "ri-eye-line", to: listingPath }] : []),
                    ...quickEdits,
                    { title: "Manage Plan", icon: "ri-price-tag-3-line", to: `${listingPath}/edit?managePlan=1` },
                  ];

                  return (
                    <li key={item.id} className="grid gap-4 p-4 @min-[36rem]/seller-listings:px-5 @min-[56rem]/seller-listings:grid-cols-[minmax(0,1fr)_auto] @min-[56rem]/seller-listings:items-center">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                          <h3 className="max-w-full break-words font-body text-base font-bold leading-snug text-foreground-950">{item.title}</h3>
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold leading-none ${status.className}`}>{status.label}</span>
                          <TierBadge tier={item.tier} featured={item.featured} />
                        </div>
                        {item.tier === "Classified" && item.classifiedExpiresAt && (
                          <p className="mt-1 text-sm text-foreground-700">
                            Classified ends <time dateTime={item.classifiedExpiresAt}>{new Date(item.classifiedExpiresAt).toLocaleDateString("en", { dateStyle: "long" })}</time>. No automatic charge.
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap items-start gap-x-3 gap-y-1 text-sm text-foreground-700">
                          {item.category && <span className="min-w-0 break-words">{decodeEntities(item.category)}</span>}
                          {item.location && (
                            <span className="inline-flex min-w-0 items-start gap-1.5">
                              <i className="ri-map-pin-line shrink-0 text-primary-700" aria-hidden="true" />
                              <span className="min-w-0 break-words">{item.location}</span>
                            </span>
                          )}
                          {item.reviewCount > 0 && <span><i className="ri-star-fill mr-1 text-accent-500" aria-hidden="true" />{item.rating} ({item.reviewCount})</span>}
                        </div>
                      </div>

                      {item.publicationPending ? (
                        <span role="status" className="text-sm text-foreground-700">Publication will retry automatically.</span>
                      ) : <div role="group" aria-label={`Actions for ${item.title}`} className="grid grid-cols-2 gap-2 border-t border-background-200 pt-3 @min-[36rem]/seller-listings:grid-flow-col @min-[36rem]/seller-listings:auto-cols-[minmax(0,1fr)] @min-[36rem]/seller-listings:grid-cols-none @min-[56rem]/seller-listings:flex @min-[56rem]/seller-listings:border-t-0 @min-[56rem]/seller-listings:pt-0">
                        {actions.map(({ title, icon, to }, index) => (
                          <Link key={to} to={to} className={`${listingActionClass} ${index === 0
                            ? "col-span-2 border-primary-700 bg-primary-700 text-white hover:border-primary-800 hover:bg-primary-800 @min-[36rem]/seller-listings:col-span-1"
                            : "border-background-300 bg-background-50 text-foreground-900 hover:border-primary-400 hover:bg-primary-50"
                          }`}>
                            <i className={`${icon} shrink-0 text-base leading-none`} aria-hidden="true" />
                            <span>{title}</span>
                          </Link>
                        ))}
                      </div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {showSellerWorkspace && (
            <div id="dashboard-storefront" className="scroll-mt-24">
              <VendorProductsPanel
                listings={storefrontListings}
                initialListingId={productListingId}
                initialStorefrontListingId={storefrontListingId}
              />
            </div>
          )}

          </div>

          <section id="bookings-rentals" className="scroll-mt-24" aria-labelledby="dashboard-bookings-heading">
            {bookingsSelected && loading && !isDesignPreview && <CardSkeleton count={2} className="space-y-3" />}
            {bookingsSelected && error && !isDesignPreview && <ErrorState message="Couldn't load your listings." onRetry={reload} />}
            {!showBookingHistory && (isDesignPreview || (!loading && !error)) && (
              <>
              <h2 id="dashboard-bookings-heading" className={`mb-3 ${DASHBOARD_OVERVIEW_HEADING}`}>Bookings</h2>
              <p className={`flex items-start gap-3 px-4 py-3 text-sm text-foreground-700 ${DASHBOARD_OVERVIEW_SURFACE}`}>
                <i className="ri-calendar-event-line text-lg leading-none text-primary-800" aria-hidden="true" />
                Enable bookings on a listing to manage them here.
              </p>
              </>
            )}

          {showBookingHistory && (
          <>
            <div className="mb-3">
              <h2 id="dashboard-bookings-heading" className={DASHBOARD_OVERVIEW_HEADING}>Bookings &amp; rentals</h2>
              <p className="mt-1 text-sm text-foreground-600">Paid bookings confirm automatically. Free requests need your approval.</p>
            </div>

            <div className={`p-4 ${DASHBOARD_OVERVIEW_SURFACE}`}>
              {showScheduling && <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {bookingListings.map((listing) => (
                  <Link
                    key={listing.id || listing.slug}
                    to={listing.status === "publish" && listing.slug
                      ? listingQuickEditPath(listing.slug, "bookings", "seller")
                      : `/listings/${listing.slug}/edit?manageBookings=1#booking-settings`}
                    className="group rounded-2xl border border-background-200 bg-background-50 p-4 shadow-sm transition duration-200 hover:-translate-y-1 hover:border-background-300 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    aria-label={`Edit appointments and bookings for ${listing.title}`}
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-100 text-lg text-primary-800 transition group-hover:bg-primary-200">
                      <i className="ri-calendar-schedule-line" aria-hidden="true" />
                    </span>
                    <span className="mt-3 block text-[10px] font-bold uppercase tracking-[0.16em] text-primary-800">
                      {listing.title}
                    </span>
                    <span className="mt-1 flex items-center justify-between gap-3 text-sm font-semibold text-foreground-950">
                      Edit Appointments/Bookings
                      <i className="ri-arrow-right-line text-primary-700 transition group-hover:translate-x-1" aria-hidden="true" />
                    </span>
                    <span className="mt-1 block text-xs leading-relaxed text-foreground-600">
                      Update availability, rates, meeting times and seasonal pricing.
                    </span>
                  </Link>
                ))}
              </div>}
              <BookingOwnerNotifications key={email} listings={bookingListings} config={notificationConfig} />
              {notificationConfig && <div className="mb-5"><BookingAlertsInbox key={email} audience="owner" /></div>}
              <div className="mb-4 flex flex-wrap items-center justify-end gap-3">
                {(archiveSupported || notificationConfig) && (
                  <div role="group" aria-label="Booking history" className="mr-auto inline-flex flex-wrap rounded-full border border-background-200 bg-background-50 p-0.5">
                    <button
                      type="button"
                      aria-pressed={!viewingArchivedBookings && !viewingUpcomingBookings}
                      onClick={() => setBookingView("current")}
                      className="min-h-9 rounded-full px-3 text-xs font-semibold text-foreground-700 transition hover:bg-primary-50 aria-pressed:bg-primary-100 aria-pressed:text-primary-800"
                    >
                      Current bookings
                    </button>
                    {notificationConfig && (
                      <button
                        type="button"
                        aria-pressed={viewingUpcomingBookings}
                        onClick={() => setBookingView("upcoming")}
                        className="min-h-9 rounded-full px-3 text-xs font-semibold text-foreground-700 transition hover:bg-primary-50 aria-pressed:bg-primary-100 aria-pressed:text-primary-800"
                      >
                        Upcoming confirmed
                      </button>
                    )}
                    {archiveSupported && (
                      <button
                        type="button"
                        aria-pressed={viewingArchivedBookings}
                        onClick={() => setBookingView("archived")}
                        className="min-h-9 rounded-full px-3 text-xs font-semibold text-foreground-700 transition hover:bg-primary-50 aria-pressed:bg-primary-100 aria-pressed:text-primary-800"
                      >
                        Archived ({archivedCount})
                      </button>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={reloadBookings}
                  className="inline-flex items-center gap-1.5 rounded-full border border-primary-200 bg-primary-50 px-3 py-1.5 text-xs font-semibold text-primary-700 transition hover:bg-primary-100 hover:text-primary-900 cursor-pointer"
                >
                  <i className="ri-refresh-line" /> Refresh
                </button>
              </div>

              {!bookingsLoading && !bookingsError && !viewingArchivedBookings && !viewingUpcomingBookings && deletableRejectedBookings.length > 0 && (
                <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-background-200 bg-background-100/70 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-foreground-800">
                    <input
                      type="checkbox"
                      checked={allRejectedSelected}
                      onChange={toggleAllRejectedBookings}
                      disabled={bulkDeleteBusy}
                      className="h-4 w-4 rounded border-background-300 text-primary-700 focus:ring-primary-500"
                    />
                    Select all rejected ({deletableRejectedBookings.length})
                  </label>
                  <button
                    type="button"
                    onClick={deleteSelectedBookings}
                    disabled={selectedBookingIds.length === 0 || bulkDeleteBusy}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-accent-200 bg-accent-50 px-4 py-2 text-xs font-semibold text-accent-800 transition hover:border-accent-300 hover:bg-accent-100 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <i className="ri-delete-bin-line" aria-hidden="true" />
                    {bulkDeleteBusy ? "Deleting selected…" : `Delete selected (${selectedBookingIds.length})`}
                  </button>
                </div>
              )}

            {bookingError && (
              <p className="mb-4 text-xs text-accent-600 font-label">{bookingError}</p>
            )}
            {bookingNotice && (
              <p role="status" className="mb-4 text-xs text-primary-800 font-label">{bookingNotice}</p>
            )}
            {bookingsLoading && <CardSkeleton count={2} className="space-y-3" />}
            {bookingsError && (
              <ErrorState message="Couldn't load bookings and rentals." onRetry={reloadBookings} />
            )}
            {!bookingsLoading && !bookingsError && visibleBookings.length === 0 && (
              <div className="rounded-2xl border border-dashed border-secondary-300 bg-background-50/70 p-8 text-center">
                <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-primary-100 text-primary-700"><i className="ri-calendar-event-line text-xl" /></span>
                <p className="text-sm text-foreground-600 font-label mt-2">
                  {viewingArchivedBookings
                    ? "No archived bookings yet."
                    : viewingUpcomingBookings
                      ? "No upcoming confirmed bookings."
                      : "No current booking or rental requests."}
                </p>
              </div>
            )}
            {!bookingsLoading && !bookingsError && visibleBookings.length > 0 && (
              <div className="space-y-3">
                {visibleBookings.map((booking) => {
                  const archived = booking.archived === true;
                  const paid = booking.paymentStatus === "paid";
                  const requiresPayment = booking.amountCents > 0;
                  return (
                    <div
                      key={booking.id}
                      id={`booking-${booking.id}`}
                      className="scroll-mt-24 rounded-xl border border-background-200/70 bg-background-50 p-4 sm:p-5"
                    >
                      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] items-start gap-4">
                        <div className="min-w-0 [overflow-wrap:anywhere]">
                          <div className="flex flex-wrap items-center gap-2 mb-2">
                            <h3 className="font-heading text-base font-medium text-foreground-950">
                              {booking.name} · {booking.listingTitle}
                            </h3>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              booking.status === "confirmed"
                                ? "bg-primary-100 text-primary-800"
                                : booking.status === "declined"
                                ? "bg-accent-100 text-accent-800"
                                : "bg-secondary-100 text-secondary-900"
                            }`}>
                              {booking.status}
                            </span>
                            {requiresPayment && (
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                paid ? "bg-primary-100 text-primary-800" : "bg-background-200 text-foreground-700"
                              }`}>
                                {paid ? "Paid" : `Awaiting $${(booking.amountCents / 100).toFixed(2)}`}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-600 font-label">
                            {isRentalBookingType(booking.bookingType) ? <>
                              <span><i className="ri-calendar-check-line mr-1" />{bookingRateUnit(booking.bookingType) === "night" ? "Check-in" : "Start"}: {booking.checkIn}</span>
                              <span><i className="ri-calendar-close-line mr-1" />{bookingRateUnit(booking.bookingType) === "night" ? "Check-out" : "End"}: {booking.checkOut}</span>
                              <span>{booking.units || booking.nights} {booking.rateUnit || bookingRateUnit(booking.bookingType)}{(booking.units || booking.nights) === 1 ? "" : "s"}</span>
                            </> : <>
                              <span><i className="ri-calendar-line mr-1" />{booking.preferredDate || "Date not specified"}</span>
                              <span><i className="ri-time-line mr-1" />{booking.preferredTime || "Time not specified"}</span>
                              {booking.timezone && <span>{booking.timezone.replaceAll("_", " ")}</span>}
                              <span>{booking.durationMinutes} minutes</span>
                            </>}
                            {booking.email && <a href={`mailto:${booking.email}`} className="hover:text-primary-700">{booking.email}</a>}
                            {booking.phone && <a href={`tel:${booking.phone}`} className="hover:text-primary-700">{booking.phone}</a>}
                          </div>
                          {booking.notes && (
                            <p className="text-xs text-foreground-600 font-label mt-2">{booking.notes}</p>
                          )}
                          {paid && (
                            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-label text-foreground-600">
                              <span>Customer paid <strong className="text-foreground-900">${(booking.amountCents / 100).toFixed(2)}</strong></span>
                              <span>Connect767 fee ({booking.platformFeePercent || 10}%) <strong className="text-foreground-900">${((booking.platformFeeAmountCents ?? Math.round(booking.amountCents * 0.1)) / 100).toFixed(2)}</strong></span>
                              <span>Your payout <strong className="text-primary-800">${((booking.ownerPayoutAmountCents ?? Math.floor(booking.amountCents * 0.9)) / 100).toFixed(2)}</strong></span>
                            </div>
                          )}
                        </div>
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          {!archived && booking.status === "declined" && booking.paymentStatus !== "paid" && (
                            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-background-300 bg-background-50 px-3 py-2 text-xs font-semibold text-foreground-700">
                              <input
                                type="checkbox"
                                checked={selectedBookingIds.includes(booking.id)}
                                onChange={() => toggleBookingSelection(booking.id)}
                                disabled={bulkDeleteBusy || bookingBusy === booking.id}
                                className="h-4 w-4 rounded border-background-300 text-primary-700 focus:ring-primary-500"
                                aria-label={`Select rejected booking from ${booking.name || "customer"}`}
                              />
                              Select
                            </label>
                          )}
                          {booking.status === "confirmed" && booking.meetingUrl && (
                            <a
                              href={booking.meetingUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-primary-600 text-background-50 text-xs font-semibold"
                            >
                              <i className="ri-video-chat-line" /> Join meeting
                            </a>
                          )}
                          {booking.status === "confirmed" && booking.meetingInstructions && (
                            <div className="w-full rounded-lg border border-primary-100 bg-primary-50/70 px-3 py-2.5">
                              <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-primary-800">Meeting instructions</p>
                              <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-foreground-700 font-label [overflow-wrap:anywhere]">
                                {booking.meetingInstructions}
                              </p>
                            </div>
                          )}
                          {booking.status === "confirmed" && (
                            <BookingCalendarActions booking={booking} managementUrl="/dashboard#bookings-rentals" />
                          )}
                          {(archived || (booking.status === "confirmed" && booking.canArchive === true)) && (
                            <button
                              type="button"
                              onClick={() => updateBookingArchive(booking, !archived)}
                              disabled={bookingBusy !== null}
                              className="inline-flex items-center gap-1.5 rounded-md border border-background-300 px-3 py-2 text-xs font-semibold text-foreground-700 transition hover:border-primary-200 hover:bg-primary-50 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <i className={archived ? "ri-arrow-go-back-line" : "ri-archive-line"} aria-hidden="true" />
                              {archived ? "Restore booking" : "Archive booking"}
                            </button>
                          )}
                          {!archived && booking.status === "pending" && (!requiresPayment || paid) && (
                            <button
                              type="button"
                              onClick={() => changeBookingStatus(booking, "confirmed")}
                              disabled={bookingBusy === booking.id}
                              className="px-3 py-2 rounded-md bg-primary-500 text-background-50 text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Confirm
                            </button>
                          )}
                          {!archived && booking.status === "pending" && (
                            <button
                              type="button"
                              onClick={() => changeBookingStatus(booking, "declined")}
                              disabled={bookingBusy === booking.id}
                              className="px-3 py-2 rounded-md border border-background-300 text-xs font-semibold text-foreground-700 cursor-pointer disabled:opacity-50"
                            >
                              Decline
                            </button>
                          )}
                          {!archived && booking.status === "declined" && (
                            <button
                              type="button"
                              onClick={() => deleteBooking(booking)}
                              disabled={bookingBusy === booking.id}
                              className="inline-flex items-center gap-1.5 rounded-md border border-accent-200 bg-accent-50 px-3 py-2 text-xs font-semibold text-accent-800 transition hover:border-accent-300 hover:bg-accent-100 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                              aria-label={`Delete rejected booking from ${booking.name || "customer"}`}
                            >
                              <i className="ri-delete-bin-line" aria-hidden="true" />
                              {bookingBusy === booking.id ? "Deleting…" : "Delete rejected booking"}
                            </button>
                          )}
                          {paid && booking.ownerPayoutStatus === "pending" && (
                            <button
                              type="button"
                              onClick={() => cashOutBooking(booking)}
                              disabled={bookingBusy === booking.id}
                              className="inline-flex items-center gap-1.5 rounded-md bg-foreground-950 px-3 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                            >
                              <i className="ri-wallet-3-line" /> Cash out ${(booking.ownerPayoutAmountCents / 100).toFixed(2)}
                            </button>
                          )}
                          {paid && ["requested", "processing", "paid"].includes(booking.ownerPayoutStatus) && (
                            <span className="inline-flex items-center gap-1.5 rounded-md border border-background-300 px-3 py-2 text-xs font-semibold text-foreground-700">
                              <i className={booking.ownerPayoutStatus === "paid" ? "ri-checkbox-circle-line text-primary-700" : "ri-time-line text-secondary-700"} />
                              {booking.ownerPayoutStatus === "paid" ? "Payout sent" : booking.ownerPayoutStatus === "processing" ? "Payout processing" : "Cash-out requested"}
                            </span>
                          )}
                        </div>
                      </div>
                      <BookingOwnerActions
                        booking={booking}
                        onChange={(message) => { setBookingNotice(message); reloadBookings(); }}
                        disabled={bookingBusy !== null}
                      />
                      <BookingOwnerNotificationDetails key={email} booking={booking} config={notificationConfig} />
                    </div>
                  );
                })}
              </div>
            )}
            </div>
          </>
          )}
          </section>
          <div hidden={bookingsSelected}>
            <AccountOrderHistory key={email || "preview"} preview={isDesignPreview} />
          </div>
          <section id="dashboard-settings" hidden={bookingsSelected} className="scroll-mt-24" aria-labelledby="dashboard-settings-heading">
            <h2 id="dashboard-settings-heading" className={`mb-3 ${DASHBOARD_OVERVIEW_HEADING}`}>Account settings</h2>
            <div className={`flex flex-col items-start px-4 py-2 text-sm font-semibold text-primary-800 ${DASHBOARD_OVERVIEW_SURFACE}`}>
              <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to={`/auth/forgot-password${email ? `?email=${encodeURIComponent(email)}` : ""}`}>Reset account password</Link>
              {planListings.length === 1 && (
                <Link
                  className="inline-flex min-h-11 items-center underline underline-offset-4"
                  to={`/listings/${planListings[0].slug}/edit?managePlan=1`}
                >
                  Upgrade or downgrade listing plan
                </Link>
              )}
              {planListings.length > 1 && (
                <details className="max-w-full">
                  <summary className="cursor-pointer py-3 underline underline-offset-4">Upgrade or downgrade listing plan</summary>
                  <ul className="ml-3 border-l border-background-200 pl-3">
                    {planListings.map((listing) => (
                      <li key={listing.id || listing.slug}>
                        <Link
                          className="inline-flex min-h-11 items-center break-words py-2 underline underline-offset-4"
                          to={`/listings/${listing.slug}/edit?managePlan=1`}
                        >
                          {listing.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
