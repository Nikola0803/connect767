export default function ListingNameBadge({ listing, profile = false }) {
  const label = [
    listing.verified && (profile ? "Verified business" : "Verified profile"),
    listing.paidClassified && "Active Classified membership",
  ].filter(Boolean).join(" · ");
  if (!label) return null;

  const size = profile
    ? "-mr-[1.25em] ml-[0.25em] inline-block align-[-0.06em] text-[0.75em]"
    : "shrink-0 text-base leading-none";
  return (
    <i
      className={`ri-verified-badge-fill text-primary-600 ${size}`}
      role="img"
      aria-label={label}
      title={label}
    />
  );
}
