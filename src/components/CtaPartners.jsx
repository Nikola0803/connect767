import { Link } from "react-router-dom";

export default function CtaPartners() {
  return (
    <section className="w-full border-t border-background-200/70 bg-background-50 px-4 py-10 md:px-8 lg:px-12">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-3">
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
