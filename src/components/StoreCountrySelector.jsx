import { useEffect, useRef, useState } from "react";
import {
  STORE_COUNTRIES,
  getStoreCountryCode,
  setStoreCountryCode,
} from "../lib/currency";

export default function StoreCountrySelector({ compact = false }) {
  const [open, setOpen] = useState(false);
  const [countryCode, setCountry] = useState(getStoreCountryCode);
  const rootRef = useRef(null);
  const country = STORE_COUNTRIES[countryCode];

  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  const choose = (code) => {
    setStoreCountryCode(code);
    setCountry(code);
    setOpen(false);
    window.location.reload();
  };

  return (
    <div ref={rootRef} className={`relative ${compact ? "w-full" : ""}`}>
      <button
        type="button"
        aria-label={`Store country: ${country.name}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex items-center justify-center gap-1.5 rounded-md border border-background-300 bg-background-50 font-bold text-foreground-900 shadow-sm transition-colors hover:border-primary-300 hover:bg-primary-50 ${compact ? "h-11 w-full px-4 text-sm" : "h-10 px-2.5 text-xs"}`}
      >
        <img src={country.flagSrc} alt="" className="h-[14px] w-[22px] rounded-[2px] object-cover shadow-sm" />
        <span>{country.code}</span>
        <i className={`ri-arrow-${open ? "up" : "down"}-s-line text-sm`} aria-hidden="true" />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Choose store country"
          className={`absolute z-[70] mt-2 w-64 overflow-hidden rounded-xl border border-background-200 bg-background-50 p-1.5 shadow-[0_18px_50px_rgba(20,35,27,0.2)] ${compact ? "left-0 right-0 w-full" : "right-0"}`}
        >
          {Object.values(STORE_COUNTRIES).map((option) => {
            const selected = option.code === countryCode;
            return (
              <button
                key={option.code}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => choose(option.code)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${selected ? "bg-primary-50 text-primary-900" : "text-foreground-800 hover:bg-background-100"}`}
              >
                <img src={option.flagSrc} alt="" className="h-[18px] w-7 rounded-[2px] object-cover shadow-sm" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{option.name}</span>
                  <span className="block text-[11px] text-foreground-500">Prices in {option.currency}</span>
                </span>
                {selected && <i className="ri-check-line text-primary-700" aria-hidden="true" />}
              </button>
            );
          })}
          <p className="px-3 pb-2 pt-1 text-[10px] leading-relaxed text-foreground-500">
            Dominica prices use the fixed rate EC$2.70 = US$1.00. Payments are processed in USD.
          </p>
        </div>
      )}
    </div>
  );
}
