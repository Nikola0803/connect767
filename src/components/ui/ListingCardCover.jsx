import { useState } from "react";
import { DIRECTORY_COVER_RATIO, imageCropStyle } from "../../lib/imagePosition";
import DefaultListingCover from "./DefaultListingCover";

export function ListingCoverBackdrop({ src, srcSet, sizes }) {
  return (
    <img
      aria-hidden="true"
      alt=""
      loading="lazy"
      decoding="async"
      className="listing-cover-media pointer-events-none absolute inset-0 w-full scale-105 object-cover blur-sm"
      src={src}
      srcSet={srcSet}
      sizes={sizes}
    />
  );
}

export default function ListingCardCover({ listing, alt = listing.title, sizes, withBackdrop = false }) {
  const src = listing.image || listing.coverPhoto || listing.gallery?.[0]?.src;
  if (!src) return <DefaultListingCover title={listing.title} compact />;

  // A replacement photo must start with its own dimensions and loading state.
  return <CardPhoto key={src} src={src} listing={listing} alt={alt} sizes={sizes} withBackdrop={withBackdrop} />;
}

function CardPhoto({ src, listing, alt, sizes, withBackdrop }) {
  const [failed, setFailed] = useState(false);
  const [useOriginal, setUseOriginal] = useState(false);
  const [edges, setEdges] = useState(null);
  if (failed) return <DefaultListingCover title={listing.title} compact />;

  // Only Reposition opts into the owner's crop. Smart and Full image retain
  // the complete photo, even if the owner previously tried a zoom.
  const crop = listing.coverFit === "cover"
    ? imageCropStyle(listing.coverPosition, listing.coverZoom)
    : undefined;
  const srcSet = useOriginal ? undefined : listing.coverPhotoSrcSet || undefined;
  function checkRendition({ currentTarget: photo }) {
    const { naturalWidth, naturalHeight } = photo;
    if (!naturalWidth || !naturalHeight) return;
    if (srcSet && listing.coverPhotoWidth && listing.coverPhotoHeight) {
      const ratio = listing.coverPhotoWidth / listing.coverPhotoHeight;
      // Allow for rounding when the browser reports density-adjusted dimensions.
      if (Math.abs(naturalWidth - naturalHeight * ratio) > 1 + ratio) {
        setUseOriginal(true);
        setEdges(null);
        return;
      }
    }
    if (withBackdrop) return;

    // Match object-contain, using the loaded rendition even for legacy uploads.
    const scale = naturalWidth / naturalHeight / DIRECTORY_COVER_RATIO;
    const gap = (1 - Math.min(scale, 1 / scale)) * 50;
    setEdges(gap < 0.1 ? null : {
      axis: scale < 1 ? "x" : "y",
      gap: `${gap}%`,
      src: photo.currentSrc || photo.src,
    });
  }

  return (
    <>
      {!crop && withBackdrop && <ListingCoverBackdrop src={src} srcSet={srcSet} sizes={sizes} />}
      {!crop && !withBackdrop && edges && (
        <div
          aria-hidden="true"
          className="listing-cover-edges"
          data-axis={edges.axis}
          style={{ "--edge-size": edges.gap, "--edge-photo": `url(${JSON.stringify(edges.src)})` }}
        >
          <span />
          <span />
        </div>
      )}
      <img
        loading="lazy"
        decoding="async"
        alt={alt}
        title={alt}
        className={`listing-cover-media absolute inset-0 w-full ${crop ? "object-cover" : "object-contain object-center"}`}
        style={crop}
        src={src}
        srcSet={srcSet}
        sizes={sizes}
        width={listing.coverPhotoWidth || undefined}
        height={listing.coverPhotoHeight || undefined}
        onLoad={checkRendition}
        onError={() => srcSet ? setUseOriginal(true) : setFailed(true)}
      />
    </>
  );
}
