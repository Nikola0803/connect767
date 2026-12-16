import { useState } from "react";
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
  if (failed) return <DefaultListingCover title={listing.title} compact />;

  // Keep the whole upload visible on cards. Cropping and zoom belong to the profile.
  const srcSet = useOriginal ? undefined : listing.coverPhotoSrcSet || undefined;
  function checkRendition({ currentTarget: { naturalWidth, naturalHeight } }) {
    if (!srcSet || !listing.coverPhotoWidth || !listing.coverPhotoHeight) return;
    const ratio = listing.coverPhotoWidth / listing.coverPhotoHeight;
    // Allow for rounding when the browser reports density-adjusted dimensions.
    if (Math.abs(naturalWidth - naturalHeight * ratio) > 1 + ratio) setUseOriginal(true);
  }

  return (
    <>
      {withBackdrop && <ListingCoverBackdrop src={src} srcSet={srcSet} sizes={sizes} />}
      <img
        loading="lazy"
        decoding="async"
        alt={alt}
        title={alt}
        className="listing-cover-media absolute inset-0 w-full object-contain object-center"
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
