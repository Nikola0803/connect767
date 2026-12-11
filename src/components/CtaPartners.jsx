import { Link } from "react-router-dom";

export default function CtaPartners() {
  return (
    <section className="w-full bg-background-50 px-3 pb-8 pt-4 md:px-8 lg:px-12">
      <div className="raised-panel mx-auto flex max-w-[84rem] flex-wrap items-center justify-center gap-3">
          <Link
            className="inline-flex max-w-full items-center justify-center gap-2 rounded-md bg-primary-500 px-6 py-3 text-center text-sm font-semibold text-background-50 transition-colors hover:bg-primary-600"
            to="/auth/register"
          >
            Create free account
            <i className="ri-arrow-right-line" />
          </Link>
          <Link
            className="inline-flex max-w-full items-center justify-center gap-2 rounded-md border border-background-300 bg-background-50 px-6 py-3 text-center text-sm font-semibold text-foreground-950 transition-colors hover:bg-background-100"
            to="/listings"
          >
            Browse the directory
          </Link>
      </div>
    </section>
  );
}
