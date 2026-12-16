import { useState } from "react";
import { DIRECTORY_COVER_FRAME, imageCropStyle } from "../../lib/imagePosition";
import { listingCoverSource } from "../../lib/listingCover";
import DefaultListingCover from "./DefaultListingCover";

/** One crop window for the editor, directory cards, thumbnails and profile. */
export default function ListingCover({
  listing, alt = listing.title, sizes, loading = "lazy", className = "",
  frameRef, onLoad, children, ...frameProps
}) {
  const src = listingCoverSource(listing);
  return (
    <div
      ref={frameRef}
      className={`relative w-full overflow-hidden ${DIRECTORY_COVER_FRAME} ${className}`}
      {...frameProps}
    >
      <CoverPhoto
        key={src}
        src={src}
        listing={listing}
        alt={alt}
        sizes={sizes}
        loading={loading}
        onLoad={onLoad}
      />
      {children}
    </div>
  );
}

function CoverPhoto({ src, listing, alt, sizes, loading, onLoad }) {
  const [failed, setFailed] = useState(false);
  const [useOriginal, setUseOriginal] = useState(false);
  if (!src || failed) return <DefaultListingCover title={listing.title} sizes={sizes} />;

  // WordPress supplies proportional renditions of the same featured image.
  // A missing rendition should fall back to the original before the placeholder.
  const srcSet = useOriginal ? undefined : listing.coverPhotoSrcSet || undefined;
  function handleLoad(event) {
    const { naturalWidth, naturalHeight } = event.currentTarget;
    const ratio = listing.coverPhotoWidth / listing.coverPhotoHeight;
    // A customized WordPress thumbnail may already be cropped. Discard it
    // when the aspect differs by more than browser/thumbnail rounding.
    if (srcSet && Number.isFinite(ratio) && ratio > 0 &&
        Math.abs(naturalWidth - naturalHeight * ratio) > 1 + ratio) {
      setUseOriginal(true);
      return;
    }
    onLoad?.(event);
  }

  return (
    <img
      src={src}
      srcSet={srcSet}
      sizes={srcSet ? sizes || listing.coverPhotoSizes : undefined}
      width={listing.coverPhotoWidth || undefined}
      height={listing.coverPhotoHeight || undefined}
      alt={alt}
      draggable={false}
      loading={loading}
      decoding="async"
      className="listing-cover-media absolute inset-0 w-full h-full object-cover"
      style={imageCropStyle(listing.coverPosition, listing.coverZoom)}
      onLoad={handleLoad}
      onError={() => srcSet ? setUseOriginal(true) : setFailed(true)}
    />
  );
}
