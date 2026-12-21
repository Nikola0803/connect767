import { Link } from "react-router-dom";
import BrandLogo from "./BrandLogo";

const discoverLinks = [
  { label: "Directory", href: "/listings" },
  { label: "Add a Listing", href: "/listings/submit" },
  { label: "Shop", href: "/shop" },
  { label: "Community", href: "/community" },
  { label: "Blog", href: "/blog" },
];

const companyLinks = [
  { label: "About", href: "/about", internal: true },
  { label: "Help Center", href: "/help", internal: true },
  { label: "Partners", href: "#partners" },
];

const socials = [
  { label: "Twitter", icon: "ri-twitter-x-line", href: "#twitter" },
  { label: "Instagram", icon: "ri-instagram-line", href: "https://www.instagram.com/connect767llc/" },
  { label: "Facebook", icon: "ri-facebook-line", href: "https://www.facebook.com/connect767" },
  { label: "Pinterest", icon: "ri-pinterest-line", href: "#pinterest" },
];

export default function Footer() {
  return (
    <footer
      id="site-footer"
      className="px-3 sm:px-4 md:px-8 pb-4 sm:pb-8 pt-12 md:pt-16 bg-background-50"
    >
      <div className="rounded-2xl sm:rounded-3xl bg-primary-950 text-background-50 px-5 sm:px-6 md:px-12 py-10 sm:py-12 md:py-16 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-5">
            <Link
              aria-label="Connect767 home"
              className="group mb-6 inline-flex text-background-50 [text-shadow:0_2px_5px_rgba(0,0,0,0.35)]"
              to="/"
            >
              <BrandLogo
                markFilter="drop-shadow(1px 0 0 rgba(255,255,255,0.45)) drop-shadow(-1px 0 0 rgba(255,255,255,0.45)) drop-shadow(0 1px 3px rgba(0,0,0,0.35))"
                size="large"
              />
            </Link>
            <h3 className="font-heading text-3xl md:text-4xl font-light leading-tight mb-4">
              Weekly Listings, Deals &amp; Drops
            </h3>
            <p className="text-background-50/70 text-sm mb-6 max-w-md">
              Contact us about updates on new listings and offers.
            </p>
            <a
              href="mailto:info@connect767.com?subject=Connect767%20newsletter"
              className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-md bg-accent-600 px-4 py-2.5 text-center text-sm font-semibold text-background-50 transition-colors hover:bg-accent-700"
            >
              Contact us about the newsletter
              <i className="ri-arrow-right-line shrink-0" aria-hidden="true" />
            </a>
          </div>

          <div className="lg:col-span-2">
            <h4 className="text-sm font-semibold mb-4 text-background-50">Explore</h4>
            <ul className="space-y-3 text-sm text-background-50/75">
              {discoverLinks.map((l) => (
                <li key={l.label}>
                  <Link className="hover:text-background-50 cursor-pointer" to={l.href}>
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-2">
            <h4 className="text-sm font-semibold mb-4 text-background-50">Company</h4>
            <ul className="space-y-3 text-sm text-background-50/75">
              {companyLinks.map((l) => (
                <li key={l.label}>
                  {l.internal ? (
                    <Link className="hover:text-background-50 cursor-pointer" to={l.href}>
                      {l.label}
                    </Link>
                  ) : (
                    <a className="hover:text-background-50 cursor-pointer" href={l.href}>
                      {l.label}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-3">
            <h4 className="text-sm font-semibold mb-4 text-background-50">Get in touch</h4>
            <p className="text-sm text-background-50/75"><a className="inline-flex min-h-11 items-center hover:underline md:min-h-0" href="tel:+18622532076">862-253-2076</a></p>
            <p className="text-sm text-background-50/75"><a className="inline-flex min-h-11 items-center hover:underline md:min-h-0" href="mailto:info@connect767.com">Info@connect767.com</a></p>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-background-50/15 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex max-w-full flex-wrap items-center justify-center gap-3">
            {socials.map((s) => (
              <a
                key={s.label}
                aria-label={s.label}
                href={s.href}
                className="w-9 h-9 flex items-center justify-center rounded-full bg-background-50/10 hover:bg-background-50/20 cursor-pointer"
              >
                <i className={`${s.icon} text-sm`} />
              </a>
            ))}
          </div>
          <p className="text-xs text-background-50/60">© 2026 Connect767. Crafted with care.</p>
          <div className="flex items-center gap-5 text-xs text-background-50/70">
            <Link className="hover:text-background-50 cursor-pointer" to="/privacy">
              Privacy
            </Link>
            <Link className="hover:text-background-50 cursor-pointer" to="/terms">
              Terms
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
