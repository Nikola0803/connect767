import { Link, useLocation, useNavigate } from "react-router-dom";

export function listingQuickEditPath(slug, section, fromSeller = false) {
  return `/listings/${encodeURIComponent(slug)}/edit?quickEdit=${section}${fromSeller ? "&from=seller" : ""}`;
}

export const listingQuickEditActions = [
  { section: "photos", title: "Edit photos", icon: "ri-image-edit-line" },
  { section: "bookings", title: "Booking settings", icon: "ri-calendar-event-line" },
];

export function ListingQuickEditNotice({ className = "" }) {
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  const saved = state?.listingQuickEditSaved;
  if (saved !== "photos" && saved !== "bookings") return null;

  const dismiss = () => {
    const { listingQuickEditSaved, ...otherState } = state;
    navigate({ pathname, search, hash }, { replace: true, preventScrollReset: true, state: otherState });
  };

  return (
    <div className={`flex items-center justify-between gap-3 rounded-xl border border-primary-200 bg-primary-50 py-1 pl-4 pr-1 text-sm font-semibold text-primary-900 ${className}`}>
      <p role="status">{saved === "photos" ? "Listing photos saved." : "Booking settings saved."}</p>
      <button type="button" onClick={dismiss} className="grid min-h-11 min-w-11 cursor-pointer place-items-center rounded-lg text-lg hover:bg-primary-100" aria-label="Dismiss save message">
        <i className="ri-close-line" aria-hidden="true" />
      </button>
    </div>
  );
}

export default function ListingQuickEditLinks({ listing, fromSeller, mobile = false }) {
  return (
    <div role="group" aria-label={`Quick edits for ${listing.title}`} className="my-1 border-y border-background-200/70 py-1">
      <p className="truncate px-4 py-1 text-xs font-semibold text-foreground-600" title={listing.title}>
        Quick edits · {listing.title}
      </p>
      {listingQuickEditActions.map(({ section, title, icon }) => (
        <Link
          key={section}
          to={listingQuickEditPath(listing.slug, section, fromSeller)}
          className={`flex items-center gap-2 px-4 text-sm text-foreground-700 hover:bg-background-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-600 ${mobile ? "min-h-11 rounded-md font-medium" : "py-2"}`}
        >
          <i className={icon} aria-hidden="true" />
          {title}
        </Link>
      ))}
    </div>
  );
}
