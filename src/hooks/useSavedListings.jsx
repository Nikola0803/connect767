import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getAccountState, updateAccountState } from "../data/repository";
import { getStoredToken } from "../lib/apiClient";

/**
 * "Save"/heart button on a listing profile (ListingProfile.jsx) — same
 * localStorage-persisted pattern as useCart.jsx, so a save survives a page
 * refresh. Signed-in users also sync a compact snapshot keyed by slug.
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
            const index = merged.findIndex((candidate) => candidate.slug === item.slug);
            if (index < 0) merged.push(item);
            // Account snapshots omit crop metadata. Only restore a local
            // manual crop when it still belongs to this exact cover.
            else if (item.coverFit === "cover" && !merged[index].coverFit && merged[index].image === item.image) {
              const { coverFit, coverZoom, coverPosition } = item;
              merged[index] = { ...merged[index], coverFit, coverZoom, coverPosition };
            }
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
              ...(listing.coverFit === "cover" && {
                coverFit: listing.coverFit,
                coverPosition: listing.coverPosition,
                coverZoom: listing.coverZoom,
              }),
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
