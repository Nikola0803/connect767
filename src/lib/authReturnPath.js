export function returnPathFor(location, overrides = {}) {
  const pathname = String(location?.pathname || "/");
  const safePathname = pathname.startsWith("/") && !pathname.startsWith("//") ? pathname : "/";
  const params = new URLSearchParams(String(location?.search || "").replace(/^\?/, ""));
  Object.entries(overrides).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") params.delete(key);
    else params.set(key, String(value));
  });
  const query = params.toString();
  const hash = String(location?.hash || "");
  return `${safePathname}${query ? `?${query}` : ""}${hash.startsWith("#") ? hash : ""}`;
}

export function authRedirectHref(mode, returnPath) {
  const safeMode = mode === "register" ? "register" : "login";
  return `/auth/${safeMode}?redirect=${encodeURIComponent(returnPath)}`;
}
