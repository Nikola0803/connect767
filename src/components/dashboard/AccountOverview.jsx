import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getUnreadMessageCount } from "../../data/repository";
import { useCart } from "../../hooks/useCart";
import { useSavedListings } from "../../hooks/useSavedListings";
import { DASHBOARD_EYEBROW, DASHBOARD_PANEL } from "./dashboardStyles";

const actions = [
  { key: "listings", label: "Listings", icon: "ri-profile-line", href: "#my-listings" },
  { key: "bookings", label: "Bookings", icon: "ri-calendar-check-line", href: "#bookings-rentals" },
  { key: "saved", label: "Saved", icon: "ri-bookmark-3-line", href: "/saved" },
  { key: "cart", label: "Cart", icon: "ri-shopping-bag-3-line", href: "/shop" },
  { key: "messages", label: "Messages", icon: "ri-message-3-line", href: "/messages" },
];

export default function AccountOverview({ listings = [], bookings = [] }) {
  const { count: cartCount, setIsOpen } = useCart();
  const { count: savedCount } = useSavedListings();
  const [messageCount, setMessageCount] = useState(0);

  useEffect(() => {
    let active = true;
    getUnreadMessageCount()
      .then((result) => active && setMessageCount(Number(result?.count) || 0))
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const counts = {
    listings: listings?.length || 0,
    bookings: bookings?.filter((booking) => !["declined", "cancelled"].includes(booking.status)).length || 0,
    saved: savedCount,
    cart: cartCount,
    messages: messageCount,
  };

  return (
    <section className={`${DASHBOARD_PANEL} mb-6 overflow-hidden`} aria-labelledby="account-overview-heading">
      <div className="flex flex-col gap-2 border-b border-background-200 bg-gradient-to-r from-primary-50 via-background-50 to-secondary-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <p className={DASHBOARD_EYEBROW}>At a glance</p>
          <h2 id="account-overview-heading" className="mt-0.5 font-heading text-lg font-semibold text-foreground-950">Your Connect767 account</h2>
        </div>
        <Link to="/listings/submit" className="inline-flex items-center gap-1.5 text-xs font-bold text-primary-800 hover:text-primary-600">
          Create a listing <i className="ri-arrow-right-line" aria-hidden="true" />
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-px bg-background-200 sm:grid-cols-5">
        {actions.map((action) => {
          const content = (
            <>
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-100 text-primary-800 transition-colors group-hover:bg-primary-600 group-hover:text-white">
                <i className={action.icon} aria-hidden="true" />
              </span>
              <span>
                <span className="block text-lg font-bold leading-none text-foreground-950">{counts[action.key]}</span>
                <span className="mt-1 block text-[11px] font-semibold text-foreground-500">{action.label}</span>
              </span>
              <i className="ri-arrow-right-s-line ml-auto text-foreground-400" aria-hidden="true" />
            </>
          );
          const className = "group flex min-h-20 items-center gap-3 bg-background-50 px-4 py-3 text-left transition-colors hover:bg-primary-50";
          if (action.key === "cart") {
            return <button key={action.key} type="button" className={className} onClick={() => setIsOpen(true)}>{content}</button>;
          }
          if (action.href.startsWith("#")) {
            return <a key={action.key} href={action.href} className={className}>{content}</a>;
          }
          return <Link key={action.key} to={action.href} className={className}>{content}</Link>;
        })}
      </div>
    </section>
  );
}
