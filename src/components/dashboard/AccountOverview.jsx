import { useState } from "react";
import { Link } from "react-router-dom";
import { DASHBOARD_OVERVIEW_SURFACE } from "./dashboardStyles";

const destinations = [
  ["#dashboard-overview", "Overview", "ri-dashboard-line"],
  ["#my-listings", "Listings", "ri-profile-line"],
  ["#dashboard-storefront", "Storefront", "ri-store-2-line"],
  ["#bookings-rentals", "Bookings", "ri-calendar-check-line"],
  ["#shop-orders", "Shop orders", "ri-shopping-bag-3-line"],
  ["#uniform-orders", "Custom uniform orders", "ri-shirt-line"],
  ["#dashboard-settings", "Account settings", "ri-settings-3-line"],
];

export default function AccountOverview({ showStorefront, activeHash }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const activeDestination = destinations.some(([href]) => href === activeHash) ? activeHash : destinations[0][0];
  const linkClass = "flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-foreground-800 hover:bg-primary-50 hover:text-primary-900 aria-[current=location]:bg-primary-100 aria-[current=location]:text-primary-900";

  return (
    <aside>
      <div className={`p-2.5 md:sticky md:top-24 md:pt-3 ${DASHBOARD_OVERVIEW_SURFACE}`}>
        <button
          type="button"
          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm font-semibold text-foreground-800 hover:bg-primary-50 md:hidden"
          aria-expanded={menuOpen}
          aria-controls="dashboard-navigation"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <i className="ri-menu-line" aria-hidden="true" /> Menu
        </button>
        <nav id="dashboard-navigation" aria-label="Dashboard navigation" className={`${menuOpen ? "grid" : "hidden"} mt-1 gap-1 md:mt-0 md:grid`}>
          {destinations.filter(([href]) => showStorefront || href !== "#dashboard-storefront").map(([href, label, icon]) => (
            <a
              key={href}
              href={href}
              aria-current={activeDestination === href ? "location" : undefined}
              onClick={() => setMenuOpen(false)}
              className={linkClass}
            >
              <i className={`${icon} shrink-0`} aria-hidden="true" />
              {label}
            </a>
          ))}
          <Link to="/dashboard/network" onClick={() => setMenuOpen(false)} className={linkClass}>
            <i className="ri-group-line shrink-0" aria-hidden="true" />
            My Network
          </Link>
          <Link to="/messages" onClick={() => setMenuOpen(false)} className={linkClass}>
            <i className="ri-chat-3-line shrink-0" aria-hidden="true" />
            Messages
          </Link>
        </nav>
      </div>
    </aside>
  );
}
