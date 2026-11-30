import { useEffect, useRef, useState } from "react";
import { getStoredToken, getStoredUser } from "../lib/apiClient";
import { logout as authLogout, refreshCurrentUser } from "../lib/authClient";

function readAuthState() {
  const token = getStoredToken();
  if (!token) return {
    isAuthenticated: false,
    email: null,
    name: null,
    accountType: null,
    profilePhoto: "",
    profilePhotoPosition: "center",
    profilePhotoZoom: 1,
    profilePhotoFallback: "",
    profilePhotoFallbackPosition: "center",
    profilePhotoFallbackZoom: 1,
  };
  const user = getStoredUser();
  return {
    isAuthenticated: true,
    email: user?.email || null,
    name: user?.name || null,
    accountType: user?.accountType || null,
    profilePhoto: user?.profilePhoto || "",
    profilePhotoPosition: user?.profilePhotoPosition || "center",
    profilePhotoZoom: Number(user?.profilePhotoZoom) || 1,
    profilePhotoFallback: user?.profilePhotoFallback || "",
    profilePhotoFallbackPosition: user?.profilePhotoFallbackPosition || "center",
    profilePhotoFallbackZoom: Number(user?.profilePhotoFallbackZoom) || 1,
  };
}

export function useAuth() {
  const [state, setState] = useState(readAuthState);
  const refreshAttempted = useRef(false);

  useEffect(() => {
    const onChange = () => setState(readAuthState());
    window.addEventListener("c767-auth-changed", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("c767-auth-changed", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  useEffect(() => {
    // Refresh once when either avatar source is absent. This upgrades an
    // already-signed-in browser from older cached user data and gives broken
    // saved profile-photo URLs a listing-cover fallback without a new login.
    if (
      !state.isAuthenticated
      || refreshAttempted.current
      || (state.profilePhoto && state.profilePhotoFallback)
    ) return;
    refreshAttempted.current = true;
    refreshCurrentUser().catch(() => {});
  }, [state.isAuthenticated, state.profilePhoto, state.profilePhotoFallback]);

  return { ...state, logout: authLogout };
}
