import { useEffect, useState } from "react";

const destinations = [
  ["#dashboard-overview", "Overview", "ri-dashboard-line"],
  ["#my-listings", "Listings", "ri-profile-line"],
  ["#dashboard-storefront", "Storefront", "ri-store-2-line"],
  ["#bookings-rentals", "Bookings", "ri-calendar-check-line"],
  ["#dashboard-settings", "Account settings", "ri-settings-3-line"],
];

export default function AccountOverview({ showStorefront }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeDestination, setActiveDestination] = useState(destinations[0][0]);

  useEffect(() => {
    const updateActiveDestination = () => {
      const hash = window.location.hash;
      const isDestination = destinations.some(([href]) => href === hash);
      setActiveDestination(isDestination ? hash : destinations[0][0]);
    };
    updateActiveDestination();
    window.addEventListener("hashchange", updateActiveDestination);
    return () => window.removeEventListener("hashchange", updateActiveDestination);
  }, []);

  return (
    <aside className="md:border-r md:border-background-300 md:pr-4">
      <div className="md:sticky md:top-24">
      <button
        type="button"
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-background-200 px-3 text-sm font-semibold text-foreground-800 md:hidden"
        aria-expanded={menuOpen}
        aria-controls="dashboard-navigation"
        onClick={() => setMenuOpen((open) => !open)}
      >
        <i className="ri-menu-line" aria-hidden="true" /> Menu
      </button>
      <nav id="dashboard-navigation" aria-label="Dashboard navigation" className={`${menuOpen ? "grid" : "hidden"} mt-2 gap-1 md:mt-0 md:grid`}>
        {destinations.filter(([href]) => showStorefront || href !== "#dashboard-storefront").map(([href, label, icon]) => (
          <a
            key={href}
            href={href}
            aria-current={activeDestination === href ? "location" : undefined}
            onClick={() => setMenuOpen(false)}
            className="flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-semibold text-foreground-800 hover:bg-primary-50 hover:text-primary-900 aria-[current=location]:bg-primary-100 aria-[current=location]:text-primary-900"
          >
            <i className={icon} aria-hidden="true" />
            {label}
          </a>
        ))}
      </nav>
      </div>
    </aside>
  );
}
