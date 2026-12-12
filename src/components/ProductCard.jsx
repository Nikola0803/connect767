import { Link, useNavigate } from "react-router-dom";
import { ReadyMadeImageWatermark } from "./ready-made/ReadyMadeImageProtection";
import { formatUsd } from "../lib/currency";
import { canPurchaseStock } from "../lib/productVariations";

export default function ProductCard({ product, onAddToCart }) {
  const navigate = useNavigate();
  // Catalog responses intentionally omit the potentially large variation
  // arrays. The product type is sufficient to route variable products to the
  // detail picker without downloading every SKU for every card.
  const hasVariations = product.type === "variable" || Boolean(product.attributes?.length && product.variations?.length);
  const requiresDetails = product.readyMade || hasVariations;
  const canQuickAdd = !requiresDetails && canPurchaseStock(product);
  const actionLabel = product.readyMade ? "View kit details" : hasVariations ? "Choose options" : canQuickAdd ? "Add to cart" : "Unavailable";

  return (
    <Link
      to={`/shop/${product.slug}`}
      className="group block rounded-xl bg-background-50 border border-background-200/70 overflow-hidden transition-all duration-200 hover:border-background-300/80 cursor-pointer"
      data-product-shop="true"
    >
      <div className="relative overflow-hidden" data-protected-ready-made={product.readyMade ? "true" : undefined}>
        <div className="aspect-square w-full overflow-hidden">
          <img
            loading="lazy"
            decoding="async"
            alt={product.title}
            title={`${product.title} — Connect767 Shop`}
            className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
            src={product.image}
            srcSet={product.gallery?.[0]?.srcSet || undefined}
            sizes="(min-width: 1280px) 25vw, (min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
            width={product.gallery?.[0]?.width || undefined}
            height={product.gallery?.[0]?.height || undefined}
            draggable={product.readyMade ? false : undefined}
          />
        </div>
        {product.readyMade && <ReadyMadeImageWatermark />}
        {product.originalPrice && (
          <span className="absolute top-3 left-3 px-2 py-1 rounded-md bg-accent-500 text-background-50 text-xs font-semibold font-label">
            Sale
          </span>
        )}
      </div>
      <div className="p-4">
        <div className="mb-1 flex items-center justify-between gap-3">
          <span className="truncate text-[10px] font-bold uppercase tracking-[0.13em] text-primary-700">
            {product.category || "Connect767 Shop"}
          </span>
          {Number(product.rating) > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-foreground-700">
              <i className="ri-star-fill text-accent-500" />
              {Number(product.rating).toFixed(1)}
            </span>
          )}
        </div>
        <h3 className="text-sm font-medium text-foreground-950 leading-snug mb-2 mt-1 group-hover:text-primary-700 transition-colors line-clamp-2">
          {product.title}
        </h3>
        {product.readyMade && (
          <p className="mb-3 text-[11px] font-semibold text-primary-700">
            {product.uniformCategory || "Uniform"} · Minimum {product.minimumOrderQuantity} units
          </p>
        )}
        <div className="flex items-center justify-between">
          <div className="flex items-baseline gap-2">
            <span className="text-base font-semibold text-foreground-950">
              {formatUsd(product.price)}
            </span>
            {product.originalPrice && (
              <span className="text-xs text-foreground-400 line-through">
                {formatUsd(product.originalPrice)}
              </span>
            )}
          </div>
          <button
            aria-label={
              requiresDetails ? `${actionLabel} for ${product.title}` : canQuickAdd ? `Add ${product.title} to cart` : `${product.title} unavailable`
            }
            title={actionLabel}
            disabled={!requiresDetails && !canQuickAdd}
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (requiresDetails) {
                navigate(`/shop/${product.slug}`);
                return;
              }
              onAddToCart(product);
            }}
            className="w-9 h-9 flex items-center justify-center rounded-lg transition-all cursor-pointer bg-primary-500 text-background-50 hover:bg-primary-600 active:scale-95 disabled:cursor-not-allowed disabled:bg-background-300"
          >
            <i className={`text-base ${requiresDetails ? "ri-equalizer-2-line" : "ri-shopping-cart-2-line"}`} />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5 mt-3">
          {product.tags.map((tag) => (
            <span
              key={tag}
              className="px-2 py-0.5 text-xs rounded-md bg-secondary-100 text-secondary-800 font-label"
            >
              {tag}
            </span>
          ))}
        </div>
      </div>
    </Link>
  );
}
