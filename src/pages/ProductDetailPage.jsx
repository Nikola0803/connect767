import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAsync } from "../hooks/useAsync";
import { useCart } from "../hooks/useCart";
import { getProductBySlug } from "../data/repository";
import { uniformShippingPolicy } from "../data/uniformShippingPolicy";
import Button from "../components/ui/Button";
import { Spinner, ErrorState } from "../components/ui/States";
import DominicaCheckoutNotice from "../components/DominicaCheckoutNotice";
import { readyMadeSockDisclosure } from "../lib/readyMadeSocks";
import {
  canPurchaseStock,
  formatVariationOption,
  isVariationOptionAvailable,
  matchVariation,
  normalizeVariationAttributeName,
  onBackorder,
} from "../lib/productVariations";
import { detectLegacySizeChart, explicitSizeChart } from "../lib/productSizeGuide";
import { ReadyMadeCaptureShield, ReadyMadeImageWatermark } from "../components/ready-made/ReadyMadeImageProtection";
import useReadyMadeImageProtection from "../hooks/useReadyMadeImageProtection";
import { formatUsd, getCurrencyDisclosure, getStoreCountry } from "../lib/currency";
import { rememberRecentlyViewed } from "../lib/recentlyViewed";
import ShopReviews from "../components/ShopReviews";
import { shopReviewPage, syncShopProductSchema } from "../lib/shopReviews";

function formatKitPrice(amount) {
  return formatUsd(amount, { decimals: Number.isInteger(amount * getStoreCountry().usdRate) ? 0 : 2 });
}

export default function ProductDetailPage() {
  const { slug } = useParams();
  const { data: product, loading, error, reload } = useAsync(() => getProductBySlug(slug), [slug]);
  const { addItem } = useCart();
  const [selections, setSelections] = useState({});
  const [added, setAdded] = useState(false);
  const [selectedImage, setSelectedImage] = useState("");
  const [detectedSizeChart, setDetectedSizeChart] = useState(null);
  const captureShieldActive = useReadyMadeImageProtection(Boolean(product?.readyMade));
  const reviewPage = useMemo(() => shopReviewPage(product?.reviewData), [product]);

  useEffect(() => {
    if (!loading && product?.slug === slug) syncShopProductSchema(product, reviewPage);
  }, [loading, product, reviewPage, slug]);

  useEffect(() => {
    setSelections({});
    setAdded(false);
    setSelectedImage("");
    setDetectedSizeChart(null);
  }, [slug]);

  useEffect(() => {
    if (!product) return undefined;
    rememberRecentlyViewed({
      type: "product",
      slug: product.slug || slug,
      title: product.title,
      image: product.image || product.gallery?.[0]?.src || "",
    });
    let cancelled = false;
    const knownChart = product.sizeChart || explicitSizeChart(product.gallery);
    if (knownChart) {
      setDetectedSizeChart(knownChart);
      return undefined;
    }

    detectLegacySizeChart(product.gallery, product.description, product.attributes).then((chart) => {
      if (!cancelled) setDetectedSizeChart(chart);
    });
    return () => {
      cancelled = true;
    };
  }, [product, slug]);

  const sizeChart = product?.sizeChart || detectedSizeChart;

  const hasVariations = product?.type === "variable" || Boolean(product?.attributes?.length && product?.variations?.length);
  const allSelected = !hasVariations || Boolean(product?.attributes?.length && product.attributes.every((a) => selections[a.name]));
  const purchasableVariations = useMemo(() => (product?.variations || []).filter(canPurchaseStock), [product]);
  const previewVariation = useMemo(() => {
    if (!hasVariations || !Object.values(selections).some(Boolean)) return null;
    return matchVariation(purchasableVariations, selections) || matchVariation(product.variations, selections);
  }, [hasVariations, product, purchasableVariations, selections]);
  const matchedVariation = allSelected ? previewVariation : null;

  const gallery = useMemo(() => {
    if (!product) return [];
    const images = [
      ...(product.gallery || []).filter((image) => image.src !== sizeChart?.src),
      ...(product.variations || []).map((variation) => ({
        src: variation.image,
        alt: `${product.title} — product variation`,
      })),
    ];
    if (product.image && !images.some((image) => image.src === product.image)) {
      images.unshift({ src: product.image, alt: product.title });
    }
    return images.filter(
      (image, index) =>
        image?.src && images.findIndex((candidate) => candidate?.src === image.src) === index
    );
  }, [product, sizeChart?.src]);

  useEffect(() => {
    const nextImage = previewVariation?.image || product?.image || gallery[0]?.src || "";
    if (nextImage) setSelectedImage(nextImage);
  }, [gallery, previewVariation?.image, product?.image]);

  if (loading) return <Spinner className="pt-16 md:pt-20 min-h-[60vh]" />;
  if (error) {
    return (
      <div className="pt-16 md:pt-20">
        <ErrorState message="Couldn't load this product." onRetry={reload} />
      </div>
    );
  }
  if (!product) {
    return (
      <div className="pt-16 md:pt-20 px-4 md:px-8 lg:px-12 py-24 text-center">
        <h1 className="font-heading text-2xl text-foreground-950 mb-2">Product not found</h1>
        <p className="text-sm text-foreground-600 mb-6">
          We couldn't find a product at this address.
        </p>
        <Button to="/shop" icon="ri-arrow-right-line">
          Back to shop
        </Button>
      </div>
    );
  }

  const displayPrice = matchedVariation?.price ?? product.price;
  const displayOriginalPrice = matchedVariation?.onSale
    ? matchedVariation.regularPrice
    : !hasVariations
      ? product.originalPrice
      : null;
  const displayImage = selectedImage || matchedVariation?.image || product.image;
  const displayImageRecord = gallery.find((image) => image.src === displayImage);
  const stockItem = hasVariations ? matchedVariation : product;
  const canAddToCart = allSelected && canPurchaseStock(stockItem);
  const hasPurchasableVariations = purchasableVariations.length > 0;
  const optionNames = (product.attributes || []).map(({ name }) => name.toLowerCase().replace("colour", "color"));
  const chooseOptions = optionNames.length === 2 && optionNames.includes("size") && optionNames.includes("color")
    ? "Choose size and color"
    : `Choose ${optionNames.join(" and ") || "product options"}`;
  let purchaseLabel = "Add to cart";
  let availabilityMessage = product.readyMade ? "" : "In stock and ready to ship.";
  if (hasVariations && !hasPurchasableVariations) {
    purchaseLabel = "Out of stock";
    availabilityMessage = "Currently out of stock.";
  } else if (!allSelected) {
    purchaseLabel = chooseOptions;
    availabilityMessage = `${chooseOptions} to check availability.`;
  } else if (!canAddToCart) {
    purchaseLabel = hasVariations ? "Combination unavailable" : product.purchasable === false ? "Unavailable" : "Out of stock";
    availabilityMessage = hasVariations
      ? "That combination is unavailable. Please choose another option."
      : product.purchasable === false ? "Currently unavailable for purchase." : "Currently out of stock.";
  } else if (!product.readyMade && onBackorder(stockItem)) {
    availabilityMessage = "Available on backorder.";
  }
  const minimumQuantity = product.minimumOrderQuantity || 1;
  const uniformUnit = product.uniformCategory === "other" ? "item" : "kit";

  const handleAddToCart = () => {
    if (!canAddToCart) return;
    const variationLabel = hasVariations
      ? product.attributes
        .map((attribute) =>
          selections[attribute.name]
            ? formatVariationOption(attribute.name, selections[attribute.name])
            : ""
        )
        .filter(Boolean)
        .join(" / ")
      : "";
    const wasAdded = addItem(
      {
        slug: product.slug,
        title: product.title,
        image: displayImage,
        price: displayPrice,
        stockQuantity: product.stockQuantity,
        backordersAllowed: product.backordersAllowed,
        needsShipping: product.needsShipping,
        storeAvailability: product.storeAvailability,
        variationName: (product.attributes || []).map((attribute) => attribute.name).join(" / "),
        variationOptions: (product.variations || []).map((variation) => ({
          ...variation,
          label: product.attributes
            .map((attribute) => {
              const attributeKey = normalizeVariationAttributeName(attribute.name);
              const value = Object.entries(variation.attributes || {}).find(
                ([name]) => normalizeVariationAttributeName(name) === attributeKey
              )?.[1];
              return value ? formatVariationOption(attribute.name, value) : "";
            })
            .filter(Boolean)
            .join(" / "),
        })),
        readyMade: product.readyMade,
        uniformCategory: product.uniformCategory,
        minimumOrderQuantity: product.minimumOrderQuantity,
        uniformKitContents: product.uniformKitContents,
        uniformSocksIncluded: product.uniformSocksIncluded,
        productionTimeline: product.productionTimeline,
      },
      matchedVariation ? { ...matchedVariation, label: variationLabel } : null,
      1
    );
    if (!wasAdded) return;
    setAdded(true);
    setTimeout(() => setAdded(false), 2000);
  };

  return (
    <div className="pt-16 md:pt-20">
      <ReadyMadeCaptureShield active={captureShieldActive} />
      <div className="w-full px-4 md:px-8 lg:px-12 py-4 border-b border-background-200/70 bg-background-50">
        <div className="max-w-6xl mx-auto flex items-center gap-2 text-xs font-label text-foreground-500">
          <Link className="hover:text-foreground-800 cursor-pointer" to="/">
            Home
          </Link>
          <i className="ri-arrow-right-s-line text-xs" />
          <Link
            className="hover:text-foreground-800 cursor-pointer"
            to={product.readyMade ? "/shop?category=ready-made-designs" : "/shop"}
          >
            {product.readyMade ? "Pre-Design Uniforms" : "Shop"}
          </Link>
          <i className="ri-arrow-right-s-line text-xs" />
          <span className="text-foreground-800 font-medium truncate">{product.title}</span>
        </div>
      </div>

      <div className="w-full px-4 md:px-8 lg:px-12 py-10">
        <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-10">
          <div>
            <div className="relative rounded-2xl overflow-hidden border border-background-200/70 aspect-square bg-background-50" data-protected-ready-made={product.readyMade ? "true" : undefined}>
              <img
                key={displayImage}
                src={displayImage}
                srcSet={displayImageRecord?.srcSet || undefined}
                sizes="(min-width: 768px) 50vw, 100vw"
                width={displayImageRecord?.width || undefined}
                height={displayImageRecord?.height || undefined}
                alt={
                  displayImageRecord?.alt ||
                  (matchedVariation ? `${product.title} — selected variation` : product.title)
                }
                className="w-full h-full object-cover object-top transition-opacity duration-200"
                draggable={product.readyMade ? false : undefined}
              />
              {product.readyMade && <ReadyMadeImageWatermark />}
              {displayOriginalPrice && (
                <span className="absolute top-4 left-4 px-2.5 py-1 rounded-md bg-accent-500 text-background-50 text-xs font-semibold font-label">
                  Sale
                </span>
              )}
            </div>

            {gallery.length > 1 && (
              <div
                className="grid grid-cols-4 sm:grid-cols-5 gap-2 mt-3"
                aria-label="Product gallery"
              >
                {gallery.map((image, index) => (
                  <button
                    key={image.src}
                    type="button"
                    onClick={() => setSelectedImage(image.src)}
                    aria-label={`View product image ${index + 1}`}
                    aria-pressed={displayImage === image.src}
                    data-protected-ready-made={product.readyMade ? "true" : undefined}
                    className={`relative aspect-square overflow-hidden rounded-lg border-2 bg-background-50 transition-colors cursor-pointer ${
                      displayImage === image.src
                        ? "border-primary-500"
                        : "border-background-200 hover:border-primary-300"
                    }`}
                  >
                    <img
                      src={image.src}
                      srcSet={image.srcSet || undefined}
                      sizes="96px"
                      width={image.width || undefined}
                      height={image.height || undefined}
                      alt=""
                      className="w-full h-full object-cover object-top"
                      draggable={product.readyMade ? false : undefined}
                    />
                    {product.readyMade && <ReadyMadeImageWatermark compact />}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <h1 className="font-heading text-3xl md:text-4xl font-light text-foreground-950 mb-4">
              {product.title}
            </h1>
            {reviewPage && (reviewPage.ratingCount > 0 || reviewPage.reviewsOpen) && (
              <a href="#product-reviews" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-primary-800 hover:underline">
                <i aria-hidden="true" className={reviewPage.ratingCount ? "ri-star-fill text-amber-600" : "ri-star-line"} />
                {reviewPage.ratingCount
                  ? `${reviewPage.averageRating} out of 5 · ${reviewPage.ratingCount} rating${reviewPage.ratingCount === 1 ? "" : "s"}`
                  : "Write the first review"}
              </a>
            )}
            {!product.readyMade && <div className="flex items-baseline gap-3 mb-6">
              <span className="text-2xl font-semibold text-foreground-950">
                {formatUsd(displayPrice)}
              </span>
              {displayOriginalPrice && (
                <span className="text-base text-foreground-400 line-through">
                  {formatUsd(displayOriginalPrice)}
                </span>
              )}
            </div>}

            {product.readyMade && (
              <div className="mb-6 rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-950">
                <p className="font-semibold">
                  {hasVariations && !matchedVariation ? "From " : ""}
                  {formatKitPrice(displayPrice)} per {uniformUnit} · {minimumQuantity}-{uniformUnit} minimum · {formatKitPrice(displayPrice * minimumQuantity)} before shipping and tax
                </p>
                {minimumQuantity > 1 && (
                  <p className="mt-1 text-xs leading-relaxed text-primary-800">
                    Combine ready-made designs in the same category to meet the minimum.
                  </p>
                )}
                {product.uniformCategory === "goalkeeper" && (
                  <p className="mt-1 text-xs leading-relaxed text-primary-800">
                    Order goalkeeper kits with a ready-made soccer order.
                  </p>
                )}
                {product.uniformKitContents && <p className="mt-2 text-xs leading-relaxed">{product.uniformKitContents}</p>}
                {(uniformUnit === "kit" || typeof product.uniformSocksIncluded === "boolean") && (
                  <p className="mt-1 text-xs leading-relaxed">
                    {readyMadeSockDisclosure(product)}
                  </p>
                )}
                <p className="mt-1 text-xs leading-relaxed">
                  Made to order. {product.productionTimeline
                    ? product.productionTimeline
                    : "Production timing is not listed. Contact Connect767 to confirm."}
                </p>
                {product.needsShipping && product.storeAvailability === "both" && (
                  <a href={`/help#${uniformShippingPolicy.anchor}`} className="mt-2 inline-block text-xs font-semibold underline underline-offset-2">
                    View pre-designed uniform shipping rates
                  </a>
                )}
              </div>
            )}
            <p className="-mt-4 mb-6 text-xs text-foreground-500">{getCurrencyDisclosure()}</p>

            {hasVariations && (
              <div className="mb-6 space-y-4">
                {(product.attributes || []).map((attr) => (
                  <fieldset key={attr.name} className="min-w-0">
                    <legend className="mb-2 block text-xs font-semibold text-foreground-800">
                      {attr.name}
                      {selections[attr.name] && (
                        <span className="text-foreground-500 font-normal">
                          {" "}&mdash; {formatVariationOption(attr.name, selections[attr.name])}
                        </span>
                      )}
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {attr.options.map((option) => {
                        const optionAvailable = isVariationOptionAvailable(
                          product.variations,
                          selections,
                          attr.name,
                          option
                        );

                        return (
                          <button
                            key={option}
                            type="button"
                            disabled={!optionAvailable}
                            aria-pressed={selections[attr.name] === option}
                            onClick={() =>
                              setSelections((s) => ({ ...s, [attr.name]: option }))
                            }
                            className={`min-h-11 max-w-full rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors [overflow-wrap:anywhere] sm:min-h-0 ${
                              selections[attr.name] === option
                                ? "bg-primary-500 text-background-50 border-primary-500 cursor-pointer"
                                : optionAvailable
                                  ? "bg-background-50 text-foreground-700 border-background-300 hover:border-primary-300 cursor-pointer"
                                  : "bg-background-100 text-foreground-300 border-background-200 cursor-not-allowed line-through"
                            }`}
                          >
                            {formatVariationOption(attr.name, option)}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                ))}
                {Object.values(selections).some(Boolean) && (
                  <button type="button" className="min-h-11 text-xs font-semibold text-primary-700 underline"
                    onClick={() => setSelections({})}>Clear options</button>
                )}
              </div>
            )}

            {product.tags?.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-6">
                {product.tags.map((tag) => (
                  <span
                    key={tag}
                    className="px-2.5 py-1 text-xs rounded-md bg-secondary-100 text-secondary-800 font-label"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            {(sizeChart || product.sizeGuideText) && (
              <section
                className="mb-6 border-y border-background-200 py-5"
                aria-labelledby="product-size-guide-heading"
              >
                <div className="mb-3 flex items-center justify-between gap-4">
                  <h2
                    id="product-size-guide-heading"
                    className="font-heading text-xl text-foreground-950"
                  >
                    Size guide
                  </h2>
                  {sizeChart?.src && (
                    <a
                      href={sizeChart.src}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-semibold text-primary-700 hover:text-primary-900"
                    >
                      Open full size <i className="ri-external-link-line" />
                    </a>
                  )}
                </div>
                {sizeChart?.src && (
                  <div className="overflow-hidden rounded-xl border border-background-200 bg-white p-3">
                    <img
                      src={sizeChart.src}
                      srcSet={sizeChart.srcSet || undefined}
                      sizes="(min-width: 768px) 50vw, 100vw"
                      width={sizeChart.width || undefined}
                      height={sizeChart.height || undefined}
                      alt={sizeChart.alt || `${product.title} size guide`}
                      className="mx-auto max-h-[32rem] w-full object-contain"
                    />
                  </div>
                )}
                {product.sizeGuideText && (
                  <pre className="mt-3 overflow-x-auto whitespace-pre-wrap rounded-xl bg-background-100 p-4 font-label text-xs leading-relaxed text-foreground-700">
                    {product.sizeGuideText}
                  </pre>
                )}
              </section>
            )}
            <section className="mb-6" aria-labelledby="product-description-heading">
              <h2
                id="product-description-heading"
                className="font-heading text-xl text-foreground-950 mb-2"
              >
                Product description
              </h2>
              <p className="text-sm text-foreground-600 leading-relaxed whitespace-pre-line">
                {product.description ||
                  `Made in the Connect767 shop network — ${product.category?.toLowerCase() || "quality"} goods shipped straight from Dominica.`}
              </p>
            </section>

            {availabilityMessage && <p className="text-sm font-medium text-foreground-700 mb-4" role="status">{availabilityMessage}</p>}

            <Button
              variant={added ? "primary" : "primary"}
              size="lg"
              icon={added ? "ri-check-line" : "ri-shopping-cart-2-line"}
              iconPosition="left"
              disabled={!canAddToCart}
              onClick={handleAddToCart}
            >
              {added ? "Added to cart" : purchaseLabel}
            </Button>
            {(hasVariations ? hasPurchasableVariations : canAddToCart) && <DominicaCheckoutNotice items={[product]} className="mt-4" />}
          </div>
        </div>
        {reviewPage && <ShopReviews key={product.id} product={product} page={reviewPage} />}
      </div>
    </div>
  );
}
