import { Link, useLocation, useNavigate } from "react-router-dom";

export function listingQuickEditPath(slug, section, fromSeller = false) {
  return `/listings/${encodeURIComponent(slug)}/edit?quickEdit=${section}${fromSeller ? "&from=seller" : ""}`;
}

const actions = [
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

export default function ListingQuickEditLinks({ slug, fromSeller = false }) {
  return (
    <div className={fromSeller ? "flex flex-wrap gap-2" : "grid gap-2 sm:grid-cols-2 lg:grid-cols-1"}>
      {actions.map(({ section, title, icon }) => (
        <Link
          key={section}
          to={listingQuickEditPath(slug, section, fromSeller)}
          className={`inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 ${
            section === "photos" && !fromSeller
              ? "bg-primary-600 text-background-50 hover:bg-primary-700"
              : "border border-background-300 bg-background-50 text-foreground-800 hover:border-primary-400 hover:bg-primary-50"
          }`}
        >
          <i className={icon} aria-hidden="true" />
          {title}
        </Link>
      ))}
    </div>
  );
}
