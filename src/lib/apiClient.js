import { config } from "./config";
import { cachedRequest, clearRequestCache } from "./requestCache";

class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

const INVALID_SESSION_CODES = new Set([
  "c767_no_token",
  "c767_bad_token",
  "c767_bad_signature",
  "c767_bad_payload",
  "c767_expired_token",
  "c767_revoked_token",
  "c767_user_not_found",
]);

export function clearInvalidSession(status, payload, token = getStoredToken()) {
  if (status === 401 && token && token === getStoredToken() && INVALID_SESSION_CODES.has(payload?.code)) {
    setStoredUser(null);
    setStoredToken(null);
  }
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 502, 503, 504]);

async function performRequest(url, options, token, designGuestToken) {
  const headers = new Headers(options.headers);
  if (options.body != null && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (designGuestToken && !headers.has("X-C767-Guest-Token")) {
    headers.set("X-C767-Guest-Token", designGuestToken);
  }

  const timeoutMs = Number(options.timeoutMs) || (String(options.method || "GET").toUpperCase() === "GET" ? 15000 : 30000);
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) abortFromCaller();
  else options.signal?.addEventListener("abort", abortFromCaller, { once: true });
  const timeout = window.setTimeout(() => controller.abort("timeout"), timeoutMs);
  let res;
  try {
    const { timeoutMs: _timeoutMs, retry: _retry, retryDelayMs: _retryDelayMs, invalidatesCache: _invalidatesCache, ...fetchOptions } = options;
    res = await fetch(url, { ...fetchOptions, headers, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted && !options.signal?.aborted) {
      throw new ApiError("The server took too long to respond. Please try again.", 408, { code: "c767_request_timeout" });
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abortFromCaller);
  }
  const text = await res.text();
  let payload = null;
  let invalidJson = false;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      invalidJson = true;
      payload = { message: res.ok ? "The server returned an invalid response." : text.trim() };
    }
  }

  if (!res.ok) {
    clearInvalidSession(res.status, payload, token);
    throw new ApiError(payload?.message || res.statusText, res.status, payload);
  }
  if (invalidJson) {
    throw new ApiError(payload.message, 502, payload);
  }
  return payload;
}

async function performRequestWithRetry(url, options, token, designGuestToken) {
  const method = String(options.method || "GET").toUpperCase();
  const attempts = method === "GET" && options.retry !== false ? 2 : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await performRequest(url, options, token, designGuestToken);
    } catch (error) {
      const retryable = error instanceof ApiError
        ? RETRYABLE_STATUS.has(error.status)
        : error instanceof TypeError;
      if (!retryable || attempt === attempts - 1 || options.signal?.aborted) throw error;
      const configuredDelay = Number(options.retryDelayMs);
      const delay = Number.isFinite(configuredDelay) ? Math.max(0, configuredDelay) : 250;
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
  }
  return null;
}

async function request(url, { anonymous = false, ...options } = {}) {
  const token = anonymous ? null : getStoredToken();
  let designGuestToken = "";
  if (!anonymous) {
    try { designGuestToken = localStorage.getItem("c767_design_guest_token") || ""; } catch { /* optional design-session context */ }
  }
  const method = String(options.method || "GET").toUpperCase();
  const cacheable = method === "GET" && !token && !designGuestToken && options.cache !== "no-store";

  if (cacheable) {
    return cachedRequest(url, () => performRequestWithRetry(url, options, token, designGuestToken));
  }

  const payload = await performRequestWithRetry(url, options, token, designGuestToken);
  if (method !== "GET" && options.invalidatesCache !== false) clearRequestCache();
  return payload;
}

function buildQuery(params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") query.set(key, value);
  });
  const qs = query.toString();
  return qs ? `?${qs}` : "";
}

/** WordPress core REST API (wp/v2) — listings CPT, blog posts, taxonomies. */
export const wpClient = {
  get(path, params, options = {}) {
    return request(`${config.wpApiUrl}${path}${buildQuery(params)}`, options);
  },
  post(path, body) {
    return request(`${config.wpApiUrl}${path}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
};

/** Custom endpoints exposed by the companion Connect767 plugin. */
export const customClient = {
  get(path, params, options = {}) {
    return request(`${config.customApiUrl}${path}${buildQuery(params)}`, options);
  },
  post(path, body, options = {}) {
    return request(`${config.customApiUrl}${path}`, {
      ...options,
      method: "POST",
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  },
  del(path, options = {}) {
    return request(`${config.customApiUrl}${path}`, { ...options, method: "DELETE" });
  },
};

/** Public WooCommerce Store API — read-only product compatibility fallback. */
export const wcStoreClient = {
  get(path, params) {
    return request(`${config.wcStoreApiUrl}${path}${buildQuery(params)}`);
  },
};

export function getStoredToken() {
  try {
    return localStorage.getItem("c767_auth_token");
  } catch {
    return null;
  }
}

export function setStoredToken(token) {
  try {
    if (token) localStorage.setItem("c767_auth_token", token);
    else localStorage.removeItem("c767_auth_token");
  } catch {
    /* localStorage unavailable (e.g. private mode) — auth just won't persist */
  }
  window.dispatchEvent(new CustomEvent("c767-auth-changed"));
}

/**
 * The JWT payload only carries `user_id` (see class-jwt.php) — no email or
 * name, so there's nothing to usefully decode client-side. Login/register
 * responses include the full user object already, so that's cached
 * directly instead; useAuth.js reads it back rather than trying to decode
 * the token.
 */
export function getStoredUser() {
  try {
    const raw = localStorage.getItem("c767_auth_user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredUser(user) {
  try {
    if (user) localStorage.setItem("c767_auth_user", JSON.stringify(user));
    else localStorage.removeItem("c767_auth_user");
  } catch {
    /* localStorage unavailable — auth just won't persist */
  }
  window.dispatchEvent(new CustomEvent("c767-auth-changed"));
}

export { ApiError };
