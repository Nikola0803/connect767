import { DEFAULT_LISTING_COVER, DEFAULT_LISTING_COVER_BASE } from "../../lib/listingCover";

export default function DefaultListingCover({ title = "Listing", compact = false }) {
  const imageUrl = DEFAULT_LISTING_COVER.url;

  return (
    <div
      role="img"
      aria-label={`Connect767 default cover for ${title}`}
      className="relative isolate h-full w-full overflow-hidden bg-primary-100"
    >
      {!compact && (
        <div
          aria-hidden="true"
          className="absolute -inset-3 bg-cover bg-center opacity-20 blur-xl"
          style={{ backgroundImage: `url(${imageUrl})` }}
        />
      )}
      <img
        src={imageUrl}
        srcSet={`${DEFAULT_LISTING_COVER_BASE}-300x225.png 300w, ${DEFAULT_LISTING_COVER_BASE}-768x576.png 768w, ${DEFAULT_LISTING_COVER_BASE}-1024x768.png 1024w, ${imageUrl} ${DEFAULT_LISTING_COVER.width}w`}
        sizes={compact ? "(max-width: 640px) 100vw, 420px" : "(max-width: 1024px) 100vw, 1200px"}
        width={DEFAULT_LISTING_COVER.width}
        height={DEFAULT_LISTING_COVER.height}
        alt=""
        loading="lazy"
        decoding="async"
        className="listing-cover-media relative z-10 h-full w-full max-h-full max-w-full object-cover object-center"
      />
    </div>
  );
}
