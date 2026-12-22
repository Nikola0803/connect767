import { useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthLayout from "../components/AuthLayout";
import DemoModeNotice from "../components/DemoModeNotice";
import Button from "../components/ui/Button";
import { FormField, Input } from "../components/ui/FormField";
import { login, register } from "../lib/authClient";
import { finishUniformReturn } from "../lib/uniformDraftStorage";
import { isLiveApi } from "../lib/config";
import { getMyListings } from "../data/repository";
import { listingOnboardingRequired } from "../lib/listingOnboarding";
import { trackMarketingEventOnce } from "../lib/marketingAnalytics";
import {
  authRedirectHref,
  clearPendingCheckout,
  clearPendingMember,
  isBuyerReturn,
  pendingCheckoutReturn,
  pendingMemberReturn,
  rememberPendingCheckout,
  rememberPendingMember,
  safeAuthReturnPath,
  safeMemberReturnPath,
} from "../lib/authReturnPath";

export default function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const pathname = location.pathname.toLowerCase().replace(/\/$/, "");
  const signingIn = pathname === "/auth/login";
  const search = new URLSearchParams(location.search);
  const requested = safeAuthReturnPath(search.get("redirect"));
  const profileReturn = safeMemberReturnPath(requested);
  const resumeMember = signingIn && !search.has("redirect") && !search.has("buyer") ? pendingMemberReturn() : "";
  const member = pathname === "/auth/register/member"
    || (search.get("member") === "1" && (!requested || Boolean(profileReturn)))
    || Boolean(resumeMember);
  const redirect = member ? profileReturn || resumeMember : requested || (signingIn ? pendingCheckoutReturn() : "");
  const buyer = !member && (pathname === "/auth/register/buyer" || isBuyerReturn(redirect));
  const loginPath = authRedirectHref("login", redirect, { buyer, member });
  const registerPath = buyer && !redirect ? "/auth/register/buyer" : authRedirectHref("register", redirect, { buyer, member });
  const rememberReturn = () => (member ? rememberPendingMember : rememberPendingCheckout)(redirect);
  const clearReturn = member ? clearPendingMember : clearPendingCheckout;

  const switchTab = (next) => {
    navigate(next === "login" ? loginPath : registerPath, { replace: true, state: location.state });
  };

  return (
    <AuthLayout
      title={
        signingIn ? "Welcome back" : member ? "Create your member account" : buyer ? "Create your buyer account" : "Create account"
      }
      subtitle={
        redirect === "/design-studio"
          ? "Sign in or create an account to generate a design."
          : signingIn
          ? member ? "Sign in to follow profiles and manage your network." : buyer ? "Sign in to continue your uniform order." : "Manage your listings, orders, and uniform designs."
          : member ? "Follow profiles with a private Connect767 account." : buyer ? "Save your team roster and continue to checkout." : "Join Connect767 and reach more customers."
      }
    >
      <div className="mb-5 inline-flex w-full items-center gap-1 rounded-xl bg-background-100 p-1">
        <button
          type="button"
          onClick={() => switchTab("login")}
          className={`flex-1 cursor-pointer rounded-lg py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 ${
            signingIn
              ? "bg-primary-600 text-white"
              : "text-foreground-500 hover:text-foreground-800"
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => switchTab("register")}
          className={`flex-1 cursor-pointer rounded-lg py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 ${
            !signingIn
              ? "bg-primary-600 text-white"
              : "text-foreground-500 hover:text-foreground-800"
          }`}
        >
          Register
        </button>
      </div>

      {!isLiveApi && <DemoModeNotice className="mb-5" />}

      {signingIn
        ? <LoginForm redirect={redirect || (member ? "/listings" : "")} registerPath={registerPath} rememberReturn={rememberReturn} clearReturn={clearReturn} />
        : (member || buyer) && <RegisterForm destination={redirect || (member ? "/listings" : "/checkout")} loginPath={loginPath} rememberReturn={rememberReturn} clearReturn={clearReturn} />}
    </AuthLayout>
  );
}

function LoginForm({ redirect, registerPath, rememberReturn, clearReturn }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: location.state?.email || "", password: "" });
  const [error, setError] = useState("");
  const [verificationPending, setVerificationPending] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const update = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const result = await login(form);
      if (result?.verificationRequired) {
        rememberReturn();
        setVerificationPending(true);
        return;
      }
      finishUniformReturn(redirect);
      clearReturn();
      if (redirect) {
        navigate(redirect, { replace: true });
        return;
      }
      let needsFirstListing = result?.user?.accountType === "business" && listingOnboardingRequired();
      if (!needsFirstListing && isLiveApi && result?.user?.accountType === "business") {
        try {
          const listings = await getMyListings();
          needsFirstListing = !listings.some((listing) => listing.status === "publish");
        } catch {
          // A temporary listings request failure should not block an existing
          // owner from signing in. The dashboard can retry its own data load.
        }
      }
      if (needsFirstListing) {
        navigate("/dashboard", { replace: true });
      } else {
        navigate(safeAuthReturnPath(location.state?.from) || "/");
      }
    } catch (err) {
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div role="alert" className="px-4 py-3 rounded-lg bg-accent-50 border border-accent-200 text-sm text-accent-700 flex items-start gap-2">
          <i className="ri-error-warning-line mt-0.5" />
          {error}
        </div>
      )}

      {verificationPending && <p role="status" className="rounded-lg bg-primary-50 p-3 text-sm text-primary-900">Check your email to verify your account, then sign in here to continue.</p>}

      <FormField label="Email" htmlFor="email">
        <Input
          id="email"
          name="username"
          type="email"
          icon="ri-mail-line"
          placeholder="you@email.com"
          value={form.email}
          onChange={update("email")}
          required
          autoComplete="username"
          autoCapitalize="none"
          enterKeyHint="next"
          className="h-12 rounded-xl bg-white focus:ring-2 focus:ring-primary-100"
        />
      </FormField>

      <FormField label="Password" htmlFor="password">
        <Input
          id="password"
          name="password"
          type="password"
          icon="ri-lock-line"
          placeholder="••••••••"
          value={form.password}
          onChange={update("password")}
          required
          autoComplete="current-password"
          enterKeyHint="go"
          className="h-12 rounded-xl bg-white focus:ring-2 focus:ring-primary-100"
        />
      </FormField>

      <div className="flex items-center justify-between gap-4 font-label text-xs">
        <label className="flex items-center gap-2 text-foreground-600 cursor-pointer">
          <input type="checkbox" className="h-4 w-4 rounded border-background-300 accent-primary-600" />
          Remember me
        </label>
        <Link to="/auth/forgot-password" onClick={rememberReturn} className="text-primary-700 hover:text-primary-800 font-semibold">
          Forgot password?
        </Link>
      </div>

      <Button type="submit" variant="primary" className="h-12 w-full rounded-xl" disabled={submitting}>
        {submitting ? "Signing in…" : "Sign in"}
      </Button>

      <p className="text-center font-label text-xs text-foreground-500">
        New to Connect767?{" "}
        <Link to={registerPath} className="font-semibold text-primary-700 hover:text-primary-800">Create an account</Link>
      </p>
    </form>
  );
}

function RegisterForm({ destination, loginPath, rememberReturn, clearReturn }) {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    agree: false,
  });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [passwordFocused, setPasswordFocused] = useState(false);
  const [emailExists, setEmailExists] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const registrationStarted = useRef(false);

  const noteRegistrationStarted = () => {
    if (registrationStarted.current) return;
    registrationStarted.current = true;
    trackMarketingEventOnce("registration_started", "registration_form");
  };

  const update = (field) => (e) =>
    setForm((f) => ({
      ...f,
      [field]: e.target.type === "checkbox" ? e.target.checked : e.target.value,
    }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setEmailExists(false);
    if (form.password !== form.confirmPassword) {
      setError("Passwords don't match. Please re-enter them.");
      return;
    }
    if (!form.agree) {
      setError("Please agree to the Terms and Privacy Policy to continue.");
      return;
    }
    setSubmitting(true);
    try {
      const result = await register({ ...form, accountType: "customer" });
      if (result?.verificationRequired) {
        rememberReturn();
        setVerificationPending(true);
        return;
      }
      finishUniformReturn(destination);
      clearReturn();
      navigate(destination, { replace: true });
    } catch (err) {
      setEmailExists(err.code === "c767_email_exists");
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (verificationPending) {
    return (
      <div className="space-y-4 rounded-xl border border-primary-200 bg-primary-50 p-4 text-sm text-primary-900" role="status">
        <p className="font-semibold">Check your email</p>
        <p>Verify your account, then sign in to continue.</p>
        <Link to={loginPath} state={{ email: form.email }} className="font-semibold underline">Return to sign in</Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} onFocus={noteRegistrationStarted} className="space-y-4">
      {error && (
        <div role="alert" className="px-4 py-3 rounded-lg bg-accent-50 border border-accent-200 text-sm text-accent-700">
          {error}
          {emailExists && <Link to={loginPath} state={{ email: form.email }} className="mt-1 block font-semibold underline">Sign in with this email</Link>}
        </div>
      )}

      <FormField label="Full name" htmlFor="name">
        <Input
          id="name"
          icon="ri-user-line"
          placeholder="Your name"
          value={form.name}
          onChange={update("name")}
          required
          autoComplete="name"
          className="h-12 rounded-xl bg-white focus:ring-2 focus:ring-primary-100"
        />
      </FormField>

      <FormField label="Email" htmlFor="reg-email">
        <Input
          id="reg-email"
          type="email"
          icon="ri-mail-line"
          placeholder="you@email.com"
          value={form.email}
          onChange={update("email")}
          required
          autoComplete="email"
          className="h-12 rounded-xl bg-white focus:ring-2 focus:ring-primary-100"
        />
      </FormField>

      <FormField label="Password" htmlFor="reg-password" hint={passwordFocused || form.password ? "At least 8 characters" : ""}>
        <Input
          id="reg-password"
          type="password"
          icon="ri-lock-line"
          placeholder="••••••••"
          minLength={8}
          value={form.password}
          onChange={update("password")}
          required
          autoComplete="new-password"
          onFocus={() => setPasswordFocused(true)}
          onBlur={() => setPasswordFocused(false)}
          className="h-12 rounded-xl bg-white focus:ring-2 focus:ring-primary-100"
        />
      </FormField>

      <FormField label="Confirm password" htmlFor="reg-confirm-password">
        <Input
          id="reg-confirm-password"
          type="password"
          icon="ri-lock-2-line"
          placeholder="••••••••"
          minLength={8}
          value={form.confirmPassword}
          onChange={update("confirmPassword")}
          required
          autoComplete="new-password"
          className="h-12 rounded-xl bg-white focus:ring-2 focus:ring-primary-100"
        />
      </FormField>

      <label className="flex cursor-pointer items-start gap-2.5 font-label text-xs leading-relaxed text-foreground-600">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-background-300 accent-primary-600"
          checked={form.agree}
          onChange={update("agree")}
          required
        />
        <span>
          I agree to the{" "}
          <a href="/terms" target="_blank" rel="noreferrer" className="text-primary-700 hover:text-primary-800 font-semibold">
            Terms
          </a>{" "}
          and{" "}
          <a href="/privacy" className="text-primary-700 hover:text-primary-800 font-semibold">
            Privacy Policy
          </a>
        </span>
      </label>

      <Button type="submit" variant="primary" className="h-12 w-full rounded-xl" disabled={submitting}>
        {submitting ? "Creating account…" : "Create account"}
      </Button>

      <p className="text-center font-label text-xs text-foreground-500">
        Already have an account?{" "}
        <Link to={loginPath} className="font-semibold text-primary-700 hover:text-primary-800">Sign in</Link>
      </p>
    </form>
  );
}
