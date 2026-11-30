const STORAGE_KEY = "c767_recently_viewed";
const MAX_ITEMS = 12;

export function getRecentlyViewed() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function rememberRecentlyViewed(item) {
  if (!item?.slug || !item?.type) return;
  const key = `${item.type}:${item.slug}`;
  const next = [
    { ...item, viewedAt: new Date().toISOString() },
    ...getRecentlyViewed().filter((entry) => `${entry.type}:${entry.slug}` !== key),
  ].slice(0, MAX_ITEMS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent("c767-recently-viewed", { detail: next }));
  } catch {
    // Discovery history is optional when storage is unavailable.
  }
}
