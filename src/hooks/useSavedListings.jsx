import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getAccountState, updateAccountState } from "../data/repository";
import { getStoredToken } from "../lib/apiClient";

/**
 * "Save"/heart button on a listing profile (ListingProfile.jsx) — same
 * localStorage-persisted pattern as useCart.jsx, so a save survives a page
 * refresh instead of disappearing the moment you navigate away. There's no
 * backend concept of a saved listing (it's guest-friendly, no login
 * required), so this is entirely client-side, keyed by slug.
 */
const SavedListingsContext = createContext(null);
const STORAGE_KEY = "c767_saved_listings";

function loadPersisted() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function SavedListingsProvider({ children }) {
  const [items, setItems] = useState(loadPersisted);
  const [accountReady, setAccountReady] = useState(false);
  const itemsRef = useRef(items);

  useEffect(() => {
    let active = true;
    const hydrate = async () => {
      setAccountReady(false);
      if (!getStoredToken()) {
        if (active) setAccountReady(true);
        return;
      }
      try {
        const state = await getAccountState();
        if (!active) return;
        setItems((localItems) => {
          const merged = [...(state?.savedListings || [])];
          localItems.forEach((item) => {
            if (!merged.some((candidate) => candidate.slug === item.slug)) merged.push(item);
          });
          itemsRef.current = merged;
          return merged;
        });
      } catch {
        // Keep the local copy available if the account-state endpoint is
        // temporarily unreachable or the CMS update is still rolling out.
      } finally {
        if (active) setAccountReady(true);
      }
    };
    hydrate();
    window.addEventListener("c767-auth-changed", hydrate);
    return () => {
      active = false;
      window.removeEventListener("c767-auth-changed", hydrate);
    };
  }, []);

  useEffect(() => {
    itemsRef.current = items;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      /* localStorage unavailable — saves just won't survive a refresh */
    }
  }, [items]);

  useEffect(() => {
    if (!accountReady || !getStoredToken()) return undefined;
    const timer = window.setTimeout(() => {
      updateAccountState({ savedListings: itemsRef.current }).catch(() => {});
    }, 500);
    return () => window.clearTimeout(timer);
  }, [items, accountReady]);

  const isSaved = (slug) => items.some((i) => i.slug === slug);

  const toggleSaved = (listing) => {
    if (!listing?.slug) return;
    setItems((prev) =>
      prev.some((i) => i.slug === listing.slug)
        ? prev.filter((i) => i.slug !== listing.slug)
        : [
            ...prev,
            {
              slug: listing.slug,
              title: listing.title,
              category: listing.category,
              image: listing.image || listing.gallery?.[0]?.src || "",
              coverPosition: listing.coverPosition,
              coverZoom: listing.coverZoom,
            },
          ]
    );
  };

  const count = useMemo(() => items.length, [items]);

  const value = { items, count, isSaved, toggleSaved };
  return <SavedListingsContext.Provider value={value}>{children}</SavedListingsContext.Provider>;
}

export function useSavedListings() {
  const ctx = useContext(SavedListingsContext);
  if (!ctx) throw new Error("useSavedListings must be used within a SavedListingsProvider");
  return ctx;
}
