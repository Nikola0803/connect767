import ListingTierCards from "./ListingTierCards";

export default function Pricing() {
  return (
    <section className="w-full bg-background-50 px-3 py-4 md:px-8 lg:px-12">
      <div className="raised-panel mx-auto max-w-[84rem]">
        <div className="mx-auto mb-8 max-w-3xl text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-secondary-100 text-secondary-900 text-xs font-medium mb-4">
            <i className="ri-price-tag-3-line" />
            Free &amp; Classified
          </div>
          <h2 className="font-heading text-3xl md:text-5xl font-light text-foreground-950 leading-tight">
            Two ways to list. <span className="italic text-primary-700">Zero pressure.</span>
          </h2>
          <p className="mt-4 text-foreground-700 text-base md:text-lg font-light">
            List for free or choose Classified for up to 15 listings, premium placement,
            a spot on Trending Listings, and early access to Shop sales and new features.
          </p>
        </div>

        <ListingTierCards className="mx-auto max-w-4xl" />
      </div>
    </section>
  );
}
