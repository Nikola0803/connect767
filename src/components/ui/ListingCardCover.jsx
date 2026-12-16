import { useState } from "react";
import { DIRECTORY_COVER_RATIO, imageCropStyle, resolveSmartImageFit } from "../../lib/imagePosition";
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

export default function ListingCardCover({ listing, alt = listing.title, sizes, fullImage = false }) {
  const src = listing.image || listing.coverPhoto || listing.gallery?.[0]?.src;
  if (!src) return <DefaultListingCover title={listing.title} compact />;

  // A replacement photo must start with its own dimensions and loading state.
  return <CardPhoto key={src} src={src} listing={listing} alt={alt} sizes={sizes} fullImage={fullImage} />;
}

function CardPhoto({ src, listing, alt, sizes, fullImage }) {
  const [failed, setFailed] = useState(false);
  const originalRatio = listing.coverPhotoHeight ? listing.coverPhotoWidth / listing.coverPhotoHeight : null;
  const [ratio, setRatio] = useState(originalRatio);
  if (failed) return <DefaultListingCover title={listing.title} compact />;

  function measurePhoto({ currentTarget: { naturalWidth, naturalHeight } }) {
    // Browsers round responsive image dimensions to whole CSS pixels. Prefer
    // the original ratio when rounding alone could change the Smart crop.
    const matchesOriginal = originalRatio && Math.abs(naturalHeight * originalRatio - naturalWidth) <= 2;
    setRatio(matchesOriginal ? originalRatio : naturalWidth / naturalHeight);
  }

  const fit = fullImage ? "contain" : resolveSmartImageFit(listing.coverFit, ratio, DIRECTORY_COVER_RATIO);
  const contained = fit === "contain";
  const srcSet = listing.coverPhotoSrcSet || undefined;
  return (
    <>
      {contained && <ListingCoverBackdrop src={src} srcSet={srcSet} sizes={sizes} />}
      <img
        loading="lazy"
        decoding="async"
        alt={alt}
        title={contained ? alt : `${alt}. Open the profile to view the original image.`}
        className={`listing-cover-media absolute inset-0 w-full ${contained ? "z-[1] object-contain" : "object-cover transition-transform duration-700 ease-out group-hover:scale-[1.025]"}`}
        src={src}
        srcSet={srcSet}
        sizes={sizes}
        width={listing.coverPhotoWidth || undefined}
        height={listing.coverPhotoHeight || undefined}
        style={imageCropStyle(listing.coverPosition, listing.coverZoom, fit)}
        onLoad={measurePhoto}
        onError={() => setFailed(true)}
      />
      {!contained && (
        <div className="absolute inset-0 z-10 bg-gradient-to-t from-foreground-950/40 via-transparent to-foreground-950/5 pointer-events-none" />
      )}
    </>
  );
}
