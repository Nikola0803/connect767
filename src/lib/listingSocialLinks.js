const platforms = {
  instagram: {
    prefix: "instagram.com/",
    hosts: ["instagram.com", "www.instagram.com"],
    handle: /^(?=.*[a-z0-9_])[a-z0-9._]+$/i,
  },
  facebook: {
    prefix: "facebook.com/",
    hosts: ["facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com", "fb.com", "www.fb.com"],
    handle: /^[a-z0-9][a-z0-9._-]*$/i,
  },
  youtube: {
    prefix: "youtube.com/@",
    hosts: ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"],
    handle: /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*$/u,
  },
  twitter: {
    prefix: "x.com/",
    hosts: ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"],
    handle: /^[a-z0-9_]+$/i,
  },
};

export const LISTING_SOCIAL_LINK_PREFIXES = Object.fromEntries(
  Object.entries(platforms).map(([key, value]) => [key, value.prefix]),
);

export function normalizeListingSocialLink(platform, value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (!input) return "";

  const config = Object.hasOwn(platforms, platform) ? platforms[platform] : null;
  if (!config || /[\s\\]/u.test(input) || /[\x00-\x1f\x7f]/u.test(input)) return null;

  const handle = input.replace(/^@/, "");
  const isBareDomain = Object.values(platforms).some(({ hosts }) => hosts.includes(input.toLowerCase()));
  if (!isBareDomain && config.handle.test(handle)) {
    return new URL(`https://${config.prefix}${handle}`).href;
  }

  // Keep complete supported links so IDs, query parameters and legacy paths survive editing.
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(input);
  if (hasScheme && !/^https?:\/\/[^/]/i.test(input)) return null;
  if (input.startsWith("///") || /%(?![a-f0-9]{2})/i.test(input)) return null;
  const urlText = hasScheme ? input : input.startsWith("//") ? `https:${input}` : `https://${input}`;
  try {
    const url = new URL(urlText);
    if (url.username || url.password || url.port || !config.hosts.includes(url.hostname) || url.pathname === "/") return null;
    return hasScheme ? input : url.href;
  } catch {
    return null;
  }
}

export function listingSocialInputValue(platform, value = "") {
  const config = Object.hasOwn(platforms, platform) ? platforms[platform] : null;
  const prefix = config ? `https://${config.prefix}` : "";
  if (typeof value !== "string") return "";
  if (!config || !value.startsWith(prefix)) return value;
  try {
    const handle = decodeURIComponent(value.slice(prefix.length));
    return normalizeListingSocialLink(platform, handle) === value ? handle : value;
  } catch {
    return value;
  }
}
