import { useState } from "react";

const destinations = [
  ["#dashboard-overview", "Overview", "ri-dashboard-line"],
  ["#my-listings", "Listings", "ri-profile-line"],
  ["#dashboard-storefront", "Storefront", "ri-store-2-line"],
  ["#bookings-rentals", "Bookings", "ri-calendar-check-line"],
  ["#dashboard-settings", "Account settings", "ri-settings-3-line"],
];

export default function AccountOverview({ showStorefront }) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <aside className="md:sticky md:top-24 md:border-r md:border-background-200 md:pr-4">
      <button
        type="button"
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-background-200 px-3 text-sm font-semibold text-foreground-800 md:hidden"
        aria-expanded={menuOpen}
        aria-controls="dashboard-navigation"
        onClick={() => setMenuOpen((open) => !open)}
      >
        <i className="ri-menu-line" aria-hidden="true" /> Dashboard menu
      </button>
      <nav id="dashboard-navigation" aria-label="Dashboard navigation" className={`${menuOpen ? "grid" : "hidden"} mt-2 gap-1 md:mt-0 md:grid`}>
        {destinations.filter(([href]) => showStorefront || href !== "#dashboard-storefront").map(([href, label, icon]) => (
          <a
            key={href}
            href={href}
            onClick={() => setMenuOpen(false)}
            className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-foreground-700 hover:bg-primary-50 hover:text-primary-900"
          >
            <i className={icon} aria-hidden="true" />
            {label}
          </a>
        ))}
      </nav>
    </aside>
  );
}
