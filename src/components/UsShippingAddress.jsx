import { useEffect, useId, useRef, useState } from "react";
import { customClient } from "../lib/apiClient";
import { Input } from "./ui/FormField";

const countryCode = (country) => /^(U\.?S\.?(?:A\.?)?|United[ _]States(?: of America)?)$/i.test(String(country || "").trim()) ? "US" : country || "";
const postal = (shipping, stateField) => ({
  address1: shipping.address1 || "",
  address2: shipping.address2 || "",
  city: shipping.city || "",
  state: shipping[stateField] || "",
  postcode: shipping.postcode || "",
  country: countryCode(shipping.country),
});

const fingerprint = (address) => JSON.stringify(postal(address, "state"));
const validFormat = (address) => Boolean(address.address1.trim() && address.city.trim() && address.state && /^\d{5}(?:-\d{4})?$/.test(address.postcode.trim()));

function readToken(key) {
  try {
    return sessionStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

export function useUsShippingAddress({ shipping, setShipping, config, email, active = true, storageKey = "shop", stateField = "state" }) {
  const address = postal(shipping, stateField);
  const required = active && config?.required === true && address.country === "US";
  const key = fingerprint(address);
  const latest = useRef(key);
  latest.current = key;
  const tokenKey = `c767_address_review_${storageKey}`;
  const [token, setToken] = useState(() => readToken(tokenKey));
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const current = result?.key === key ? result : null;
  const complete = validFormat(address);

  useEffect(() => {
    setResult((previous) => previous?.key === key ? previous : null);
  }, [key]);

  useEffect(() => {
    if (required && token) {
      setShipping((previous) => previous.addressReviewToken === token ? previous : { ...previous, addressReviewToken: token });
    }
  }, [required, setShipping, token]);

  const applyAddress = (next) => {
    const { state, ...fields } = next;
    setShipping((previous) => ({ ...previous, ...fields, [stateField]: state }));
  };

  const verify = async (candidate = address) => {
    if (busy || !validFormat(candidate)) return;
    setBusy(true);
    try {
      const response = await customClient.post("/shipping-address/verify", { shipping: candidate, reviewToken: token }, { invalidatesCache: false });
      if (latest.current !== key) return;
      if (response?.status === "verified") {
        const finalAddress = response.address || candidate;
        applyAddress(finalAddress);
        setResult({ ...response, key: fingerprint(finalAddress) });
      } else {
        setResult({ ...response, key });
      }
    } catch (error) {
      if (latest.current === key) setResult({ key, status: "unavailable", message: error.message || "Verification is temporarily unavailable. Try again." });
    } finally {
      setBusy(false);
    }
  };

  const review = async () => {
    if (busy || !complete) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || "").trim())) {
      setResult({ ...current, key, status: current?.status || "unverified", message: "Enter your email address to request manual review." });
      return;
    }
    setBusy(true);
    try {
      const response = await customClient.post("/shipping-address/review", { shipping: address, email: email.trim() });
      if (latest.current !== key) return;
      if (response?.reviewToken) {
        setToken(response.reviewToken);
        try { sessionStorage.setItem(tokenKey, response.reviewToken); } catch { /* Keep the reference in this checkout session. */ }
      }
      setResult({ ...response, key, requested: true });
    } catch (error) {
      if (latest.current === key) setResult({ key, status: "unavailable", message: error.message || "Could not request address review. Try again." });
    } finally {
      setBusy(false);
    }
  };

  return {
    required, address, complete, busy, current, verify, review,
    applySuggestion: (item) => applyAddress({
      address1: item.address1, address2: item.address2, city: item.city, state: item.state,
      postcode: item.postcode, country: "US",
    }),
    canShip: !required || current?.status === "verified",
    autocomplete: required && config.autocomplete !== false,
    reviewAvailable: required && config.reviewAvailable !== false,
  };
}

export function UsShippingStreet({ verification, onChange, onFocus, onBlur, onKeyDown, ...inputProps }) {
  const id = useId();
  const [typed, setTyped] = useState(null);
  const [group, setGroup] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const [unavailable, setUnavailable] = useState(false);
  const activeOption = suggestions[active];
  const open = Boolean(verification.autocomplete && focused && suggestions.length);

  useEffect(() => {
    if (!verification.autocomplete || !focused || typed === null || (!group && typed.trim().length < 4)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await customClient.post("/shipping-address/suggest", {
          search: typed,
          ...(group ? { selected: group.selection } : {}),
        }, { signal: controller.signal, invalidatesCache: false });
        if (!controller.signal.aborted) {
          setSuggestions(Array.isArray(data?.suggestions) ? data.suggestions : []);
          setUnavailable(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setSuggestions([]);
          setUnavailable(true);
        }
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [focused, group, typed, verification.autocomplete]);

  const choose = (suggestion) => {
    setActive(-1);
    setSuggestions([]);
    if (suggestion.selection && suggestion.entries > 1) {
      setTyped("");
      setGroup(suggestion);
    } else {
      setTyped(null);
      setGroup(null);
      verification.applySuggestion(suggestion);
    }
  };

  const navigate = (event) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || !open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => current < 0 && step < 0 ? suggestions.length - 1 : (current + step + suggestions.length) % suggestions.length);
    } else if (event.key === "Enter" && activeOption) {
      event.preventDefault();
      choose(activeOption);
    } else if (event.key === "Escape") {
      setSuggestions([]);
      setTyped(null);
      setGroup(null);
    }
  };

  if (!verification.autocomplete) {
    return <Input {...inputProps} onChange={onChange} onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown} />;
  }

  return (
    <div className={`relative ${inputProps.className || ""}`}>
      <Input
        {...inputProps}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={open ? id : undefined}
        aria-activedescendant={open && activeOption ? `${id}-${active}` : undefined}
        onFocus={(event) => { onFocus?.(event); setFocused(true); }}
        onBlur={(event) => { onBlur?.(event); setFocused(false); setSuggestions([]); setActive(-1); }}
        onChange={(event) => {
          onChange?.(event);
          setSuggestions([]);
          setUnavailable(false);
          setActive(-1);
          setTyped(event.target.value);
          if (group && !event.target.value.toLowerCase().startsWith(group.address1.toLowerCase())) setGroup(null);
        }}
        onKeyDown={navigate}
      />
      {open && (
        <ul id={id} role="listbox" className="z-30 mt-1 max-h-64 w-full overflow-y-auto overscroll-contain rounded-xl border border-background-300 bg-white py-1 shadow-lg sm:absolute">
          {suggestions.map((item, index) => (
            <li
              key={`${item.address1}-${item.address2}-${item.postcode}-${index}`}
              id={`${id}-${index}`}
              role="option"
              aria-selected={active === index}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(item)}
              className={`min-h-11 cursor-pointer px-3 py-2.5 text-sm hover:bg-primary-50 ${active === index ? "bg-primary-50" : ""}`}
            >
              <span className="block font-semibold">{[item.address1, item.address2].filter(Boolean).join(", ")}</span>
              <span className="block text-xs text-foreground-600">{item.city}, {item.state} {item.postcode}{item.selection && item.entries > 1 ? ` · ${item.entries} units` : ""}</span>
            </li>
          ))}
        </ul>
      )}
      {focused && unavailable && <p role="status" className="mt-1 text-xs text-foreground-600">Suggestions are unavailable. You can enter the address manually.</p>}
    </div>
  );
}

const labels = {
  verified: "Address verified",
  correction: "Address correction recommended",
  secondary_required: "Apartment or suite number required",
  secondary_invalid: "Apartment or suite number could not be verified",
  unverified: "Address could not be verified",
  unavailable: "Address verification unavailable",
  carrier_unavailable: "Shipping service unavailable",
  manual_review: "Manual review required",
};

function AddressSummary({ address }) {
  return <span>{[address.address1, address.address2, address.city, [address.state, address.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</span>;
}

export function UsShippingStatus({ verification }) {
  if (!verification.required) return null;
  const { address, complete, current, busy, verify, review, reviewAvailable } = verification;
  const recommended = current?.status === "correction" ? current.address : null;
  const isVerified = current?.status === "verified";
  const canRequestReview = reviewAvailable && current && !isVerified && !recommended && !current.requested && current.status !== "carrier_unavailable";
  const actionClass = "rounded-lg border border-primary-300 bg-white px-3 py-2 text-xs font-semibold text-primary-800 hover:bg-primary-50 disabled:opacity-50";
  return (
    <div className="my-3 rounded-xl border border-background-300 bg-background-50 p-3 text-xs text-foreground-800">
      <div role="status" aria-live="polite">
        <p className={`font-bold ${isVerified ? "text-primary-800" : ""}`}>{busy ? "Checking address…" : labels[current?.status] || "Address verification required"}</p>
        {current?.message && <p className="mt-1">{current.message}</p>}
        {!current && <p className="mt-1">Confirm your street, city, state, and ZIP code with Lob before checking out.</p>}
        {current?.reference && <p className="mt-1 font-semibold">{current.reference}</p>}
      </div>
      {recommended && (
        <div className="my-2 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-background-200 p-2"><p className="font-semibold">Entered address</p><AddressSummary address={address} /></div>
          <div className="rounded-lg border border-primary-200 bg-primary-50 p-2"><p className="font-semibold">Recommended address</p><AddressSummary address={recommended} /></div>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <button className={actionClass} type="button" disabled={!complete || busy} onClick={() => verify(recommended || address)}>
          {recommended ? "Confirm recommended address" : current?.status === "manual_review" ? "Recheck address" : isVerified ? "Verify again" : "Verify address"}
        </button>
        {canRequestReview && <button className={actionClass} type="button" disabled={!complete || busy} onClick={review}>Request manual review</button>}
      </div>
    </div>
  );
}
