import { DEFAULT_LISTING_COVER, DEFAULT_LISTING_COVER_BASE } from "../../lib/listingCover";

export default function DefaultListingCover({ title = "Listing", sizes = "100vw" }) {
  const imageUrl = DEFAULT_LISTING_COVER.url;

  return (
    <div
      role="img"
      aria-label={`Connect767 default cover for ${title}`}
      className="absolute inset-0"
    >
      <img
        src={imageUrl}
        srcSet={`${DEFAULT_LISTING_COVER_BASE}-300x225.png 300w, ${DEFAULT_LISTING_COVER_BASE}-768x576.png 768w, ${DEFAULT_LISTING_COVER_BASE}-1024x768.png 1024w, ${imageUrl} ${DEFAULT_LISTING_COVER.width}w`}
        sizes={sizes}
        width={DEFAULT_LISTING_COVER.width}
        height={DEFAULT_LISTING_COVER.height}
        alt=""
        loading="lazy"
        decoding="async"
        className="listing-cover-media h-full w-full object-cover"
      />
    </div>
  );
}
