import { isLiveApi } from "./config";
import { customClient, setStoredToken, setStoredUser, getStoredToken, getStoredUser } from "./apiClient";

let currentUserRefresh = null;

export async function refreshCurrentUser() {
  const token = getStoredToken();
  if (!token) return null;
  if (!isLiveApi) return getStoredUser();
  // An old tab's response must never replace the current account's owner ID.
  if (currentUserRefresh?.token !== token) {
    const promise = customClient
      .get("/auth/me")
      .then((payload) => {
        if (token !== getStoredToken()) return null;
        if (payload?.user) setStoredUser(payload.user);
        return payload?.user || null;
      })
      .finally(() => {
        if (currentUserRefresh?.promise === promise) currentUserRefresh = null;
      });
    currentUserRefresh = { token, promise };
  }
  return currentUserRefresh.promise;
}

/**
 * Auth against the Connect767 CMS plugin's self-contained JWT endpoints
 * (connect767/v1/auth/login, /auth/register) — no third-party JWT plugin
 * required, works from a plain plugin install. See connect767-cms's
 * includes/class-rest-auth.php and includes/class-jwt.php.
 *
 * Until VITE_WP_BASE_URL is set, both functions simulate success so the UI
 * can be built and tested end-to-end without a backend.
 */

export async function login({ email, password }) {
  if (!isLiveApi) {
    await simulateLatency();
    if (!email || !password) throw new AuthError("Email and password are required.");
    const fakeToken = `local-dev-token.${btoa(email)}`;
    const user = { email, name: email.split("@")[0] };
    setStoredToken(fakeToken);
    setStoredUser(user);
    return { token: fakeToken, user };
  }

  try {
    const payload = await customClient.post("/auth/login", { email, password });
    return applyAuthResponse(payload);
  } catch (err) {
    throw new AuthError(err.payload?.message || err.message || "Incorrect email or password.", err.payload?.code);
  }
}

export async function register({ name, email, password, accountType }) {
  if (!isLiveApi) {
    await simulateLatency();
    if (!name || !email || !password) throw new AuthError("All fields are required.");
    const fakeToken = `local-dev-token.${btoa(email)}`;
    const user = { email, name, accountType };
    setStoredToken(fakeToken);
    setStoredUser(user);
    return { token: fakeToken, user };
  }

  try {
    const payload = await customClient.post("/auth/register", { name, email, password, accountType });
    return applyAuthResponse(payload);
  } catch (err) {
    throw new AuthError(err.payload?.message || err.message || "Something went wrong. Please try again.", err.payload?.code);
  }
}

export function applyAuthResponse(payload) {
  if (payload?.verificationRequired === true && !payload.token) return { verificationRequired: true };
  if (!payload?.token || !payload.user) throw new AuthError("The sign-in session could not be started. Please try again.");
  setStoredUser(payload.user);
  setStoredToken(payload.token);
  return { token: payload.token, user: payload.user };
}

export async function requestPasswordReset(email) {
  if (!isLiveApi) {
    await simulateLatency();
    return {
      message: "If an account exists for that email, a password reset link is on its way.",
    };
  }

  try {
    return await customClient.post("/auth/forgot-password", { email });
  } catch (err) {
    throw new AuthError(err.payload?.message || "We couldn't send the reset email. Please try again.");
  }
}

export async function resetPassword({ login: userLogin, key, password }) {
  if (!isLiveApi) {
    await simulateLatency();
    if (!userLogin || !key) throw new AuthError("This password reset link is invalid or incomplete.");
    if (!password || password.length < 8) throw new AuthError("Password must be at least 8 characters.");
    return { message: "Your password has been reset. You can now sign in." };
  }

  try {
    return await customClient.post("/auth/reset-password", { login: userLogin, key, password });
  } catch (err) {
    throw new AuthError(err.payload?.message || "This reset link is invalid or has expired.");
  }
}

export function logout() {
  if (isLiveApi && getStoredToken()) {
    customClient.post("/auth/logout", {}).catch(() => {});
  }
  setStoredToken(null);
  setStoredUser(null);
}

export function isAuthenticated() {
  return Boolean(getStoredToken());
}

class AuthError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "AuthError";
    this.code = code;
  }
}

function simulateLatency() {
  return new Promise((resolve) => setTimeout(resolve, 500));
}
