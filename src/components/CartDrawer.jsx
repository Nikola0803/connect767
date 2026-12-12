import { useLayoutEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useCart } from "../hooks/useCart";
import { readyMadeCartIssues } from "../lib/readyMadeMinimums";
import { readyMadeSockDisclosure } from "../lib/readyMadeSocks";
import { formatUsd, getCurrencyDisclosure } from "../lib/currency";
import DominicaCheckoutNotice from "./DominicaCheckoutNotice";
import {
  EXTRA_SOCK_PRICE,
  EMBROIDERED_LOGO_PRICE,
  INSIDE_COLLAR_PRICE,
  LONG_SLEEVE_PRICE,
  POLO_COLLAR_PRICE,
  SUPPORTER_JERSEY_PRICE,
  readyMadeExtrasStatus,
} from "./ReadyMadeCheckoutRoster";

export function readyMadeCartExtraLines(items = [], extras = {}, roster = []) {
  const status = readyMadeExtrasStatus(items, extras, roster);
  return [
    { key: "supporter", label: "Supporter Jerseys", quantity: status.supporterQuantity, unitPrice: SUPPORTER_JERSEY_PRICE, total: status.supporterTotal },
    { key: "socks", label: "Extra Socks", quantity: status.extraSocks, unitPrice: EXTRA_SOCK_PRICE, total: status.extraSocksTotal },
    { key: "polo", label: "Polo Style Collars", quantity: status.kitQuantity, unitPrice: POLO_COLLAR_PRICE, total: status.poloCollarTotal },
    { key: "sleeves", label: "Long-Sleeve Upgrades", quantity: status.longSleeveQuantity, unitPrice: LONG_SLEEVE_PRICE, total: status.longSleeveTotal },
    { key: "embroidery", label: "Embroidered Team Logos", quantity: status.kitQuantity, unitPrice: EMBROIDERED_LOGO_PRICE, total: status.embroideryTotal },
    { key: "collar", label: "Inside-Collar Logo or Message", quantity: status.kitQuantity, unitPrice: INSIDE_COLLAR_PRICE, total: status.insideCollarTotal },
  ].filter((line) => line.quantity > 0 && line.total > 0);
}

export default function CartDrawer() {
  const {
    items,
    isOpen,
    setIsOpen,
    removeItem,
    updateQuantity,
    changeVariation,
    stockNotice,
    clearStockNotice,
    readyMadeRoster,
    readyMadeExtras,
  } = useCart();
  const navigate = useNavigate();
  const drawerRef = useRef(null);
  const closeRef = useRef(null);
  const supportsDialog = typeof HTMLDialogElement !== "undefined" && typeof HTMLDialogElement.prototype.showModal === "function";
  const Drawer = supportsDialog ? "dialog" : "div";
  const uniformExtraLines = readyMadeCartExtraLines(items, readyMadeExtras, readyMadeRoster);
  const total = items.reduce((sum, item) => sum + item.price * item.qty, 0)
    + uniformExtraLines.reduce((sum, line) => sum + line.total, 0);
  const minimumIssues = readyMadeCartIssues(items);

  const close = () => setIsOpen(false);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const drawer = drawerRef.current;
    const previouslyFocused = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (supportsDialog) drawer.showModal();
    closeRef.current?.focus();

    return () => {
      if (supportsDialog && drawer.open) drawer.close();
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, [isOpen, supportsDialog]);

  const handleDrawerKey = (event) => {
    if (event.key === "Escape" && !supportsDialog) {
      event.preventDefault();
      close();
    }
    if (event.key !== "Tab") return;
    const controls = event.currentTarget.querySelectorAll("button:not(:disabled), select:not(:disabled)");
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  };

  const goToCheckout = () => {
    if (minimumIssues.length) return;
    close();
    navigate("/checkout");
  };

  if (!isOpen) return null;

  return (
    <>
      {!supportsDialog && (
        <div
          className="fixed inset-0 z-40 bg-foreground-950/30"
          onClick={close}
          aria-hidden="true"
        />
      )}
      <Drawer
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-drawer-title"
        onCancel={(event) => { event.preventDefault(); close(); }}
        onClick={(event) => { if (event.target === event.currentTarget) close(); }}
        onKeyDown={handleDrawerKey}
        className="fixed inset-y-0 right-0 left-auto z-50 m-0 h-screen max-h-none w-full max-w-none overflow-hidden bg-background-50 pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-foreground-950 shadow-lg backdrop:bg-foreground-950/30 supports-[height:100dvh]:h-dvh sm:w-[420px]"
      >
        <div className="flex h-full flex-col overflow-y-auto overscroll-contain">
          <div className="sticky top-0 z-10 flex shrink-0 items-center justify-between border-b border-background-200/70 bg-background-50 px-5 pb-4 pt-[max(1rem,env(safe-area-inset-top))]">
            <h2 id="cart-drawer-title" className="font-heading text-lg font-semibold text-foreground-950">Cart</h2>
            <button
              ref={closeRef}
              aria-label="Close cart"
              type="button"
              onClick={close}
              className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg hover:bg-background-100 sm:h-9 sm:w-9"
            >
              <i className="ri-close-line text-lg" />
            </button>
          </div>

          {stockNotice && (
            <div
              role="alert"
              className="mx-5 mt-4 flex shrink-0 gap-3 rounded-xl border border-accent-200 bg-accent-50 p-4 text-accent-950"
            >
              <i className="ri-information-line mt-0.5 text-lg text-accent-600" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">Only {stockNotice.available} available</p>
                <p className="mt-1 text-xs leading-relaxed text-accent-800">
                  {stockNotice.inCart > 0
                    ? `${stockNotice.inCart} ${stockNotice.inCart === 1 ? "item is" : "items are"} already in your cart. You can’t add more ${stockNotice.title} than the available stock.`
                    : `${stockNotice.title} is currently unavailable in the quantity requested.`}
                </p>
              </div>
              <button
                type="button"
                aria-label="Dismiss stock notice"
                onClick={clearStockNotice}
                className="h-7 w-7 flex-shrink-0 rounded-full text-accent-700 hover:bg-accent-100 cursor-pointer"
              >
                <i className="ri-close-line" />
              </button>
            </div>
          )}

          {items.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center px-5 text-center">
              <div className="w-16 h-16 flex items-center justify-center rounded-full bg-background-100 mb-4">
                <i className="ri-shopping-cart-2-line text-2xl text-foreground-300" />
              </div>
              <p className="text-foreground-600 text-sm mb-1">Your cart is empty</p>
              <p className="text-foreground-400 text-xs">Add some products to get started!</p>
            </div>
          ) : (
            <>
              <div className="shrink-0 space-y-4 px-5 py-4">
                {items.map((item) => (
                  <div
                    key={item.key}
                    className="flex gap-3 rounded-xl border border-background-200/70 bg-white p-3"
                  >
                    <div className="h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-background-100 sm:h-24 sm:w-20">
                      <img
                        src={item.image}
                        alt={item.title}
                        className="w-full h-full object-cover object-top"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h4 className="text-sm font-medium text-foreground-950 leading-snug line-clamp-2">
                        {item.title}
                      </h4>
                      <p className="mt-0.5 text-xs text-foreground-500 font-label">
                        {formatUsd(item.price)} each
                      </p>
                      {item.variationOptions?.length > 0 && (
                        <label className="mt-2 block text-[10px] font-bold uppercase tracking-[0.12em] text-foreground-500">
                          {item.variationName || "Size"}
                          <select
                            aria-label={`${item.variationName || "Size"} for ${item.title}`}
                            value={item.variationId || ""}
                            onChange={(event) => changeVariation(item.key, event.target.value)}
                            className="mt-1 h-9 w-full rounded-lg border border-background-300 bg-background-50 px-2 text-xs font-semibold normal-case tracking-normal text-foreground-900 outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
                          >
                            {item.variationOptions.map((option) => (
                              <option
                                key={option.id}
                                value={option.id}
                                disabled={option.inStock === false || option.purchasable === false}
                              >
                                {option.label}
                                {option.inStock === false ? " — Sold out" : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {item.readyMade && (
                        <p className="mt-2 text-[10px] font-semibold text-primary-700">
                          {item.uniformCategory || "Uniform"} minimum: {item.minimumOrderQuantity} kits
                        </p>
                      )}
                      {item.readyMade && item.uniformKitContents && <p className="mt-1 text-xs text-foreground-600">{item.uniformKitContents}</p>}
                      {item.readyMade && (item.uniformKitContents || item.uniformSocksIncluded != null) && (
                        <p className="mt-1 text-xs text-foreground-600">{readyMadeSockDisclosure(item)}</p>
                      )}
                      {item.readyMade && item.productionTimeline && <p className="mt-1 text-xs text-foreground-600">{item.productionTimeline}</p>}
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <div
                          className="inline-flex h-[46px] items-center rounded-lg border border-background-300 bg-background-50 sm:h-9"
                          aria-label={`Quantity for ${item.title}`}
                        >
                          <button
                            type="button"
                            aria-label={`Decrease ${item.title} quantity`}
                            disabled={item.qty <= 1}
                            onClick={() => updateQuantity(item.key, item.qty - 1)}
                            className="h-full w-11 rounded-l-lg text-foreground-700 hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer sm:w-8"
                          >
                            <i className="ri-subtract-line" />
                          </button>
                          <span className="min-w-7 text-center text-xs font-bold text-foreground-900" aria-live="polite">
                            {item.qty}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increase ${item.title} quantity`}
                            onClick={() => updateQuantity(item.key, item.qty + 1)}
                            className="h-full w-11 rounded-r-lg text-foreground-700 hover:bg-background-100 cursor-pointer sm:w-8"
                          >
                            <i className="ri-add-line" />
                          </button>
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove ${item.title}`}
                          onClick={() => removeItem(item.key)}
                          className="h-11 w-11 rounded-lg text-sm text-foreground-400 hover:bg-accent-50 hover:text-accent-500 cursor-pointer sm:h-9 sm:w-9"
                        >
                          <i className="ri-delete-bin-line" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
                {uniformExtraLines.map((line) => (
                  <div key={line.key} className="flex items-center justify-between gap-3 rounded-xl border border-primary-200 bg-primary-50/70 p-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white text-primary-700">
                        <i className="ri-shirt-line" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <strong className="block text-sm font-semibold text-foreground-950">{line.label} × {line.quantity}</strong>
                        <span className="block text-[11px] text-foreground-500">Uniform add-on · edit at checkout</span>
                      </span>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-foreground-950">{formatUsd(line.total)}</span>
                  </div>
                ))}
                {minimumIssues.length > 0 && (
                  <div role="alert" className="rounded-xl border border-accent-200 bg-accent-50 p-3 text-xs leading-relaxed text-accent-900">
                    <p className="font-bold">Complete the ready-made order minimum</p>
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {minimumIssues.map((issue) => <li key={`${issue.category}-${issue.message}`}>{issue.message}</li>)}
                    </ul>
                  </div>
                )}
              </div>
              <div className="mt-auto shrink-0 border-t border-background-200/70 bg-background-50 px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] [@media(min-height:32rem)]:sticky [@media(min-height:32rem)]:bottom-0">
                <div className="flex items-center justify-between mb-4 text-sm">
                  <span className="text-foreground-600 font-label">Subtotal</span>
                  <span className="font-semibold text-foreground-950">{formatUsd(total)}</span>
                </div>
                <p className="mb-3 text-center text-[11px] text-foreground-500">{getCurrencyDisclosure()}</p>
                <DominicaCheckoutNotice items={items} className="mb-3" />
                <button
                  type="button"
                  onClick={goToCheckout}
                  disabled={minimumIssues.length > 0}
                  className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-md bg-primary-500 text-background-50 text-sm font-semibold hover:bg-primary-600 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Checkout
                  <i className="ri-arrow-right-line" aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </div>
      </Drawer>
    </>
  );
}
