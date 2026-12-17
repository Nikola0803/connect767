import { useContext, useEffect, useRef, useState } from "react";
import { Link, NavLink, matchPath, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useCart } from "../hooks/useCart";
import BrandLogo from "./BrandLogo";
import { getUnreadMessageCount } from "../data/repository";
import { imageCropStyle } from "../lib/imagePosition";
import { prefetchNavigation, prefetchNavigationChunks } from "../lib/navigationPrefetch";
import StoreCountrySelector from "./StoreCountrySelector";
import ListingPhotoEditLink from "./ListingQuickEditLinks";
import { NetworkIdentityPicker } from "./network/NetworkProvider";
import { NetworkContext } from "./network/useNetwork";

export function AccountAvatar({
  email,
  src,
  position = "center",
  zoom = 1,
  fallbackSrc = "",
  fallbackPosition = "center",
  fallbackZoom = 1,
  className = "w-7 h-7",
}) {
  const [failed, setFailed] = useState(false);
  const [usingFallback, setUsingFallback] = useState(!src && Boolean(fallbackSrc));
  useEffect(() => {
    setFailed(false);
    setUsingFallback(!src && Boolean(fallbackSrc));
  }, [fallbackSrc, src]);
  const initial = (email || "?")[0]?.toUpperCase();
  const activeSrc = usingFallback ? fallbackSrc : src;
  const activePosition = usingFallback ? fallbackPosition : position;
  const activeZoom = usingFallback ? fallbackZoom : zoom;

  return (
    <div
      className={`${className} relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-500 text-xs font-bold text-background-50`}
    >
      <span aria-hidden="true">{initial}</span>
      {activeSrc && !failed && (
        <img
          src={activeSrc}
          alt="Profile photo"
          onError={() => {
            if (!usingFallback && fallbackSrc && fallbackSrc !== src) {
              setUsingFallback(true);
              return;
            }
            setFailed(true);
          }}
          className="absolute inset-0 h-full w-full object-cover"
          style={imageCropStyle(activePosition, activeZoom)}
        />
      )}
    </div>
  );
}

const navItems = [
  { label: "Directory", href: "/listings" },
  { label: "Shop", href: "/shop" },
  { label: "Community", href: "/community" },
  { label: "Uniform Studio", href: "/uniforms", opensNewWindow: true },
  { label: "Blog", href: "/blog" },
];

export default function Header({ showQuickNavigation = true }) {
  const { pathname, search: locationSearch } = useLocation();
  const navigate = useNavigate();
  const {
    isAuthenticated,
    email,
    profilePhoto,
    profilePhotoPosition,
    profilePhotoZoom,
    profilePhotoFallback,
    profilePhotoFallbackPosition,
    profilePhotoFallbackZoom,
    logout,
  } = useAuth();
  const network = useContext(NetworkContext);
  const ownedProfiles = network?.authenticated && network.ready ? network.profiles : [];
  const viewedSlug = matchPath("/listings/:slug", pathname)?.params.slug;
  const photoEditListing = ownedProfiles.find(({ id }) => Number(id) === Number(network?.actorId))
    || ownedProfiles.find(({ slug }) => slug === viewedSlug)
    || (ownedProfiles.length === 1 ? ownedProfiles[0] : null);
  const photoEditSource = pathname === "/dashboard" ? "seller" : "";
  const { count: cartCount, setIsOpen: setCartOpen } = useCart();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountHovered, setAccountHovered] = useState(false);
  const mobileToggle = useRef(null);
  const accountMenu = useRef(null);
  const accountToggle = useRef(null);
  const accountExpanded = accountOpen || accountHovered;
  const [unreadMessages, setUnreadMessages] = useState(0);
  // Fully transparent only at the very top of the homepage (over the hero
  // image) — it used to be transparent on "/" no matter how far you'd
  // scrolled, since this was purely path-based with no scroll tracking at
  // all, so the fixed header stayed see-through the whole way down the
  // page with nothing behind the nav links once the hero scrolled away.
  const [scrolled, setScrolled] = useState(false);
  const isReadyMadeShop = pathname === "/shop"
    && new URLSearchParams(locationSearch).get("category") === "ready-made-designs";
  const transparent = pathname === "/" && !mobileOpen && !scrolled;

  useEffect(() => {
    if (pathname !== "/") {
      setScrolled(false);
      return;
    }
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [pathname]);

  // Close the mobile menu whenever the route changes.
  useEffect(() => {
    setMobileOpen(false);
    setAccountOpen(false);
    setAccountHovered(false);
  }, [pathname, locationSearch]);

  useEffect(() => {
    if (!isAuthenticated) {
      setUnreadMessages(0);
      return undefined;
    }
    let cancelled = false;
    const refresh = () => getUnreadMessageCount()
      .then((result) => { if (!cancelled) setUnreadMessages(Number(result?.count) || 0); })
      .catch(() => {});
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isAuthenticated]);

  useEffect(() => {
    const warmRoutes = () => prefetchNavigationChunks(["/listings", "/shop", "/community"]);
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(warmRoutes, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warmRoutes, 1200);
    return () => window.clearTimeout(id);
  }, []);

  // Lock background scroll while the mobile menu is open.
  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    const desktop = window.matchMedia?.("(min-width: 80rem)");
    const closeOnDesktop = (event) => {
      if (event.matches) setMobileOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      setMobileOpen(false);
      mobileToggle.current?.focus();
    };
    document.body.style.overflow = "hidden";
    desktop?.addEventListener("change", closeOnDesktop);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      desktop?.removeEventListener("change", closeOnDesktop);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobileOpen]);

  useEffect(() => {
    if (!accountExpanded) return;
    const closeAccount = (event) => {
      if (accountMenu.current?.contains(event.target)) return;
      setAccountOpen(false);
      setAccountHovered(false);
    };
    document.addEventListener("pointerdown", closeAccount);
    return () => document.removeEventListener("pointerdown", closeAccount);
  }, [accountExpanded]);

  // Once scrolled past the hero on the homepage, use a light greenish
  // tint (the brand's primary color at low opacity) rather than the
  // solid off-white every other page's header uses — keeps some of the
  // "floating over the page" feel instead of hard-cutting to opaque.
  const wrapClass = transparent
    ? "bg-transparent"
    : pathname === "/"
    ? "bg-primary-500/10 backdrop-blur-md border-b border-primary-900/10"
    : "bg-background-50/95 backdrop-blur border-b border-background-200/70";

  const wordmarkText = transparent
    ? "text-background-50 [text-shadow:0_2px_5px_rgba(0,0,0,0.5)]"
    : "text-primary-950";
  const logoMarkFilter = transparent
    ? "drop-shadow(1px 0 0 rgba(255,255,255,0.72)) drop-shadow(-1px 0 0 rgba(255,255,255,0.72)) drop-shadow(0 1px 3px rgba(0,0,0,0.48))"
    : "drop-shadow(0 1px 1px rgba(255,255,255,0.55))";
  const iconBtnText = transparent ? "text-background-50" : "text-foreground-950";
  const navBase = transparent
    ? "text-background-50/85 hover:text-background-50 hover:bg-background-50/10"
    : "text-foreground-700 hover:text-foreground-950 hover:bg-background-100";
  const navActive = transparent
    ? "text-background-50 bg-background-50/15"
    : "text-primary-700 bg-primary-50";
  const addListingClass = transparent
    ? "border-background-50/40 text-background-50 hover:bg-background-50/10"
    : "border-background-300 text-foreground-800 hover:bg-background-100";
  const signInClass = transparent
    ? "text-background-50/85 hover:text-background-50"
    : "text-foreground-700 hover:text-foreground-950";

  const handleLogout = () => {
    logout();
    setMobileOpen(false);
    navigate("/");
  };

  const mobileNavItems = [
    { label: "Home", href: "/", icon: "ri-home-5-line" },
    { label: "Directory", href: "/listings", icon: "ri-map-pin-2-line" },
    { label: "Shop", href: "/shop", icon: "ri-shopping-bag-3-line" },
    { label: "Community", href: "/community", icon: "ri-group-line" },
    {
      label: isAuthenticated ? "Dashboard" : "Account",
      href: isAuthenticated ? "/dashboard" : "/auth/login",
      icon: isAuthenticated ? "ri-dashboard-line" : "ri-user-3-line",
    },
  ];

  return (
    <>
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${wrapClass}`}
    >
      <div className="w-full px-3 sm:px-4 md:px-8 lg:px-12 flex items-center h-16 md:h-20 pt-[env(safe-area-inset-top)]">
        <Link
          aria-label="Connect767 home"
          className={`group flex min-w-0 cursor-pointer ${wordmarkText}`}
          to="/"
        >
          <BrandLogo compactOnNarrow markFilter={logoMarkFilter} />
        </Link>
        <nav aria-label="Main navigation" className="hidden xl:flex items-center gap-1 ml-10">
          {navItems.map((item) => (
            <NavLink
              key={item.href}
              to={item.href}
              onPointerEnter={() => prefetchNavigation(item.href)}
              onFocus={() => prefetchNavigation(item.href)}
              onTouchStart={() => prefetchNavigation(item.href)}
              target={item.opensNewWindow ? "_blank" : undefined}
              rel={item.opensNewWindow ? "noopener noreferrer" : undefined}
              className={({ isActive }) =>
                `px-4 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  isActive && !(item.href === "/shop" && isReadyMadeShop) ? navActive : navBase
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1 sm:gap-2 md:gap-3">
          <div className="hidden lg:block">
            <StoreCountrySelector />
          </div>
          <button
            type="button"
            aria-label="Open cart"
            onClick={() => setCartOpen(true)}
            className="relative size-11 md:size-10 flex shrink-0 items-center justify-center rounded-lg hover:bg-background-100 cursor-pointer"
          >
            <i className={`ri-shopping-cart-2-line text-lg ${iconBtnText}`} />
            {cartCount > 0 && (
              <span className="absolute top-0.5 right-0.5 min-w-[16px] h-[16px] px-1 flex items-center justify-center rounded-full bg-accent-500 text-background-50 text-[9px] font-bold">
                {cartCount}
              </span>
            )}
          </button>

          {isAuthenticated && (
            <Link
              className={`hidden lg:inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${addListingClass}`}
              to="/listings/submit"
            >
              <i className="ri-add-line" />
              Add Listing
            </Link>
          )}

          {isAuthenticated ? (
            <div
              ref={accountMenu}
              className="relative hidden md:block"
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") setAccountHovered(true);
              }}
              onPointerLeave={() => setAccountHovered(false)}
              onBlur={(event) => {
                if (event.currentTarget.contains(event.relatedTarget)) return;
                setAccountOpen(false);
                setAccountHovered(false);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !accountExpanded) return;
                event.stopPropagation();
                setAccountOpen(false);
                setAccountHovered(false);
                accountToggle.current?.focus();
              }}
            >
              <button
                ref={accountToggle}
                type="button"
                aria-label="Account menu"
                aria-expanded={accountExpanded}
                aria-controls="header-account-menu"
                onClick={() => {
                  setAccountOpen(!accountOpen);
                  if (accountOpen) setAccountHovered(false);
                }}
                className={`flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md cursor-pointer whitespace-nowrap ${signInClass}`}
              >
                <AccountAvatar
                  email={email}
                  src={profilePhoto}
                  position={profilePhotoPosition}
                  zoom={profilePhotoZoom}
                  fallbackSrc={profilePhotoFallback}
                  fallbackPosition={profilePhotoFallbackPosition}
                  fallbackZoom={profilePhotoFallbackZoom}
                />
                <span className="hidden max-w-32 truncate xl:block">{email}</span>
                <i className="ri-arrow-down-s-line" />
              </button>
              <div id="header-account-menu" hidden={!accountExpanded} onFocus={() => setAccountOpen(true)} className="absolute right-0 top-full pt-2">
                <div className="max-h-[calc(100dvh-6rem)] w-60 overflow-y-auto rounded-lg border border-background-200/70 bg-background-50 shadow-lg py-1.5">
                  {accountExpanded && <NetworkIdentityPicker inAccountMenu className="border-b border-background-200/70 px-4 pt-2 pb-3" />}
                  <Link
                    to="/dashboard"
                    className="flex items-center gap-2 px-4 py-2 text-sm text-foreground-700 hover:bg-background-100"
                  >
                    <i className="ri-dashboard-line" />
                    Dashboard
                  </Link>
                  {accountExpanded && photoEditListing?.slug && (
                    <ListingPhotoEditLink listing={photoEditListing} source={photoEditSource} />
                  )}
                  <Link
                    to="/my-bookings"
                    className="flex items-center gap-2 px-4 py-2 text-sm text-foreground-700 hover:bg-background-100"
                  >
                    <i className="ri-calendar-check-line" aria-hidden="true" />
                    My Bookings
                  </Link>
                  <Link
                    to="/saved"
                    className="flex items-center gap-2 px-4 py-2 text-sm text-foreground-700 hover:bg-background-100"
                  >
                    <i className="ri-heart-line" />
                    Saved
                  </Link>
                  <Link
                    to="/messages"
                    className="flex items-center gap-2 px-4 py-2 text-sm text-foreground-700 hover:bg-background-100"
                  >
                    <i className="ri-chat-3-line" />
                    <span className="flex-1">Messages</span>
                    {unreadMessages > 0 && (
                      <span
                        aria-label={`${unreadMessages} unread messages`}
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-500 px-1 text-[10px] font-bold text-background-50"
                      >
                        {unreadMessages > 9 ? "9+" : unreadMessages}
                      </span>
                    )}
                  </Link>
                  <Link
                    to="/listings/submit"
                    className="flex items-center gap-2 px-4 py-2 text-sm text-foreground-700 hover:bg-background-100"
                  >
                    <i className="ri-add-line" />
                    Add a listing
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full flex items-center gap-2 px-4 py-2 text-sm text-foreground-700 hover:bg-background-100 cursor-pointer"
                  >
                    <i className="ri-logout-box-line" />
                    Sign out
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="hidden sm:flex items-center gap-1 lg:gap-2">
              <Link
                className={`hidden lg:inline-flex px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${signInClass}`}
                to="/auth/login"
              >
                Sign in
              </Link>
              <Link
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-md bg-primary-500 text-background-50 hover:bg-primary-600 transition-colors cursor-pointer whitespace-nowrap"
                to="/auth/register"
              >
                Register
              </Link>
            </div>
          )}

          <button
            ref={mobileToggle}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileOpen}
            aria-controls={mobileOpen ? "header-mobile-menu" : undefined}
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className={`xl:hidden size-11 flex shrink-0 items-center justify-center rounded-md cursor-pointer ${iconBtnText} hover:bg-background-50/10`}
          >
            <i className={`text-xl ${mobileOpen ? "ri-close-line" : "ri-menu-line"}`} />
          </button>
        </div>
      </div>

      {/* Mobile menu panel */}
      {mobileOpen && (
        <div id="header-mobile-menu" className="xl:hidden border-t border-background-200/70 bg-background-50 max-h-[calc(100vh-4rem)] supports-[height:100dvh]:max-h-[calc(100dvh-4rem)] md:max-h-[calc(100vh-5rem)] md:supports-[height:100dvh]:max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-contain">
          <nav aria-label="Mobile menu" className="flex flex-col p-4 pb-[max(1rem,env(safe-area-inset-bottom))] gap-1">
            {navItems.map((item) => (
              <NavLink
                key={item.href}
                to={item.href}
                onPointerEnter={() => prefetchNavigation(item.href)}
                onFocus={() => prefetchNavigation(item.href)}
                onTouchStart={() => prefetchNavigation(item.href)}
                target={item.opensNewWindow ? "_blank" : undefined}
                rel={item.opensNewWindow ? "noopener noreferrer" : undefined}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `px-4 py-3 text-sm font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    isActive && !(item.href === "/shop" && isReadyMadeShop)
                      ? "text-primary-700 bg-primary-50"
                      : "text-foreground-800 hover:bg-background-100"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}

            <Link
              to="/saved"
              className="flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-md text-foreground-800 hover:bg-background-100 cursor-pointer"
            >
              <i className="ri-heart-line" />
              Saved
            </Link>

            <div className="my-2 border-t border-background-200/70" />

            <div className="px-1 py-1 lg:hidden">
              <StoreCountrySelector compact />
            </div>

            <div className="my-2 border-t border-background-200/70 lg:hidden" />

            {isAuthenticated && (
              <Link
                to="/listings/submit"
                className="flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-md text-foreground-800 hover:bg-background-100 cursor-pointer"
              >
                <i className="ri-add-line" />
                Add Listing
              </Link>
            )}

            {isAuthenticated ? (
              <>
                <div className="flex items-center gap-3 px-4 py-3">
                  <AccountAvatar
                    email={email}
                    src={profilePhoto}
                    position={profilePhotoPosition}
                    zoom={profilePhotoZoom}
                    fallbackSrc={profilePhotoFallback}
                    fallbackPosition={profilePhotoFallbackPosition}
                    fallbackZoom={profilePhotoFallbackZoom}
                    className="h-8 w-8"
                  />
                  <span className="text-sm text-foreground-700 truncate">{email}</span>
                </div>
                <NetworkIdentityPicker inAccountMenu className="px-4 pb-2" />
                <Link
                  to="/dashboard"
                  className="flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-md text-foreground-800 hover:bg-background-100 cursor-pointer"
                >
                  <i className="ri-dashboard-line" />
                  Dashboard
                </Link>
                {photoEditListing?.slug && (
                  <ListingPhotoEditLink listing={photoEditListing} source={photoEditSource} mobile />
                )}
                <Link
                  to="/my-bookings"
                  className="flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-md text-foreground-800 hover:bg-background-100 cursor-pointer"
                >
                  <i className="ri-calendar-check-line" aria-hidden="true" />
                  My Bookings
                </Link>
                <Link
                  to="/messages"
                  className="flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-md text-foreground-800 hover:bg-background-100 cursor-pointer"
                >
                  <i className="ri-chat-3-line" />
                  Messages
                </Link>
                <Link
                  to="/listings/submit"
                  className="flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-md text-foreground-800 hover:bg-background-100 cursor-pointer"
                >
                  <i className="ri-add-line" />
                  Add a listing
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-md text-foreground-800 hover:bg-background-100 cursor-pointer text-left"
                >
                  <i className="ri-logout-box-line" />
                  Sign out
                </button>
              </>
            ) : (
              <div className="mt-2 grid gap-2">
                <Link
                  to="/auth/register"
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold rounded-md bg-primary-500 text-background-50 hover:bg-primary-600 cursor-pointer"
                >
                  Register
                </Link>
                <Link
                  to="/auth/login"
                  className="inline-flex items-center justify-center px-4 py-3 text-sm font-semibold rounded-md border border-background-300 text-foreground-800 hover:bg-background-100 cursor-pointer"
                >
                  Sign in
                </Link>
              </div>
            )}
          </nav>
        </div>
      )}

    </header>
      {showQuickNavigation && !mobileOpen && (
        <nav
          aria-label="Mobile quick navigation"
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-background-200/80 bg-background-50/95 px-1 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(44,37,25,0.08)] backdrop-blur-md xl:hidden"
        >
          {mobileNavItems.map((item) => {
            const active = item.href === "/"
              ? pathname === "/"
              : (pathname === item.href || pathname.startsWith(`${item.href}/`))
                && !(item.href === "/shop" && isReadyMadeShop);
            return (
              <Link
                key={item.href}
                to={item.href}
                onPointerEnter={() => prefetchNavigation(item.href)}
                onFocus={() => prefetchNavigation(item.href)}
                onTouchStart={() => prefetchNavigation(item.href)}
                aria-current={active ? "page" : undefined}
                className={`grid min-h-14 grid-rows-[20px_28px] place-items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold transition-colors ${
                  active
                    ? "text-primary-700"
                    : "text-foreground-600 hover:bg-primary-50 hover:text-primary-700"
                }`}
              >
                <i className={`${item.icon} text-lg leading-5`} aria-hidden="true" />
                <span className="text-center leading-3">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </>
  );
}
