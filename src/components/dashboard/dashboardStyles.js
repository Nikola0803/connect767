export const DASHBOARD_OVERVIEW_HEADING = "font-body text-xl font-extrabold tracking-tight text-foreground-950";

export const DASHBOARD_OVERVIEW_SURFACE = [
  "relative isolate rounded-[1.5rem] border border-background-200/90 bg-background-50 shadow-[0_10px_34px_rgba(37,30,20,0.07)]",
  "before:pointer-events-none before:absolute before:inset-x-6 before:top-0 before:z-10 before:h-[3px] before:rounded-b-full before:bg-gradient-to-r before:from-primary-500 before:via-primary-300 before:to-accent-400",
  "transition-[border-color,box-shadow] duration-300 hover:border-primary-200 hover:shadow-[0_16px_40px_rgba(31,112,78,0.11)] focus-within:border-primary-200 motion-reduce:transition-none",
].join(" ");

export const DASHBOARD_EYEBROW =
  "font-label text-[10px] font-bold uppercase tracking-[0.2em] text-primary-700";

export const DASHBOARD_SECTION_HEADING =
  "font-heading text-xl font-semibold tracking-[-0.02em] text-foreground-950 md:text-[22px]";

export const DASHBOARD_SECTION_SUBTITLE =
  "mt-1 text-sm leading-relaxed text-foreground-500";

export const DASHBOARD_PANEL =
  "rounded-[24px] border border-background-300/70 bg-background-50/95 shadow-[0_14px_40px_rgba(83,55,35,0.065)]";

export const DASHBOARD_ACTION =
  "inline-flex h-10 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50";
