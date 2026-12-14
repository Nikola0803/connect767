import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
const CHROMELESS_ROUTES = ["/uniforms", "/shop/customize", "/design-studio"];
import Header from "./components/Header";
import Footer from "./components/Footer";
import { CartProvider, useCart } from "./hooks/useCart";
import { SavedListingsProvider } from "./hooks/useSavedListings";
import ErrorBoundary from "./components/ErrorBoundary";
import ScrollToTop from "./components/ScrollToTop";
import RouteSeo from "./components/RouteSeo";
import ListingOnboardingGate from "./components/ListingOnboardingGate";
import MarketingAnalytics from "./components/MarketingAnalytics";
import RequiredFieldValidation from "./components/RequiredFieldValidation";
import { NetworkProvider } from "./components/network/NetworkProvider";
import { isBuyerReturn } from "./lib/authReturnPath";

const initialHomePageModule = window.location.pathname === "/" ? import("./pages/HomePage") : null;
const HomePage = lazy(() => initialHomePageModule || import("./pages/HomePage"));
const ShopPage = lazy(() => import("./pages/ShopPage"));
const ProductDetailPage = lazy(() => import("./pages/ProductDetailPage"));
const CheckoutPage = lazy(() => import("./pages/CheckoutPage"));
const CheckoutThankYouPage = lazy(() => import("./pages/CheckoutThankYouPage"));
const DirectoryPage = lazy(() => import("./pages/DirectoryPage"));
const CommunityPage = lazy(() => import("./pages/CommunityPage"));
const ListingDetailPage = lazy(() => import("./pages/ListingDetailPage"));
const AddListingPage = lazy(() => import("./pages/AddListingPage"));
const MatchPage = lazy(() => import("./pages/MatchPage"));
const AuthPage = lazy(() => import("./pages/AuthPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const MyNetworkPage = lazy(() => import("./components/network/MyNetworkPage"));
const CustomerBookingsPage = lazy(() => import("./pages/CustomerBookingsPage"));
const MessagesPage = lazy(() => import("./pages/MessagesPage"));
const BlogPage = lazy(() => import("./pages/BlogPage"));
const BlogPostPage = lazy(() => import("./pages/BlogPostPage"));
const UniformStudioPage = lazy(() => import("./pages/UniformStudioPage"));
const ProductCustomizerPage = lazy(() => import("./pages/ProductCustomizerPage"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const HelpPage = lazy(() => import("./pages/HelpPage"));
const PrivacyPage = lazy(() => import("./pages/PrivacyPage"));
const TermsPage = lazy(() => import("./pages/TermsPage"));
const SavedListingsPage = lazy(() => import("./pages/SavedListingsPage"));
const AIDesignStudioPage = lazy(() => import("./pages/AIDesignStudioPage"));
const ListingStorefrontPage = lazy(() => import("./pages/ListingStorefrontPage"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));
const CartDrawer = lazy(() => import("./components/CartDrawer"));

function RouteLoading() {
  return (
    <div className="min-h-[60dvh] flex items-center justify-center px-4" role="status">
      <div className="flex items-center gap-3 text-sm font-semibold text-foreground-600">
        <span className="h-5 w-5 rounded-full border-2 border-primary-200 border-t-primary-600 animate-spin" />
        Loading…
      </div>
    </div>
  );
}

function RouteBoundary({ children }) {
  const location = useLocation();
  return <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>;
}

function CartDrawerGate() {
  const { isOpen } = useCart();
  if (!isOpen) return null;
  return <Suspense fallback={null}><CartDrawer /></Suspense>;
}

function RegistrationRoute() {
  const { search } = useLocation();
  return isBuyerReturn(new URLSearchParams(search).get("redirect")) ? <AuthPage /> : <AddListingPage />;
}

function Chrome({ children }) {
  const { pathname } = useLocation();
  const bare = CHROMELESS_ROUTES.includes(pathname);

  if (bare) {
    // Landing states can be taller than one viewport. Their editors still
    // own fixed 100dvh canvases and manage overflow internally.
    return <main className="min-h-[100dvh] w-full overflow-x-hidden bg-background-50">{children}<CartDrawerGate /></main>;
  }

  return (
    <div className={`min-h-screen w-full bg-background-50 pb-[calc(4.5rem+env(safe-area-inset-bottom))] xl:pb-0 ${pathname === "/dashboard" ? "overflow-x-clip" : "overflow-x-hidden"}`}>
      <NetworkProvider>
        <Header />
        <main>{children}</main>
      </NetworkProvider>
      <Footer />
      <CartDrawerGate />
    </div>
  );
}

function App() {
  return (
    <BrowserRouter>
      <CartProvider>
        <SavedListingsProvider>
          <ScrollToTop />
          <RouteSeo />
          <MarketingAnalytics />
          <RequiredFieldValidation />
          <Chrome>
            <RouteBoundary>
              <Suspense fallback={<RouteLoading />}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/shop" element={<ShopPage />} />
                  <Route path="/shop/:slug" element={<ProductDetailPage />} />
                  <Route path="/checkout" element={<CheckoutPage />} />
                  <Route path="/checkout/thank-you" element={<CheckoutThankYouPage />} />
                  <Route path="/listings" element={<DirectoryPage />} />
                  <Route path="/community" element={<CommunityPage />} />
                  <Route path="/listings/submit" element={<AddListingPage />} />
                  <Route path="/listings/:slug/edit" element={<AddListingPage />} />
                  <Route path="/listings/:slug/shop" element={<ListingStorefrontPage />} />
                  <Route path="/match" element={<MatchPage />} />
                  <Route path="/listings/:slug" element={<ListingDetailPage />} />
                  <Route path="/saved" element={<SavedListingsPage />} />
                  <Route path="/auth/login" element={<AuthPage />} />
                  <Route path="/auth/register" element={<RegistrationRoute />} />
                  <Route path="/auth/register/buyer" element={<AuthPage />} />
                  <Route path="/auth/register/member" element={<AuthPage />} />
                  <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
                  <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
                  <Route path="/dashboard" element={<DashboardPage />} />
                  <Route path="/dashboard/network" element={<MyNetworkPage />} />
                  <Route path="/my-bookings" element={<CustomerBookingsPage />} />
                  <Route path="/messages" element={<ListingOnboardingGate><MessagesPage /></ListingOnboardingGate>} />
                  <Route path="/blog" element={<BlogPage />} />
                  <Route path="/blog/:slug" element={<BlogPostPage />} />
                  <Route path="/uniforms" element={<UniformStudioPage />} />
                  <Route path="/shop/customize" element={<ProductCustomizerPage />} />
                  <Route path="/about" element={<AboutPage />} />
                  <Route path="/help" element={<HelpPage />} />
                  <Route path="/privacy" element={<PrivacyPage />} />
                  <Route path="/terms" element={<TermsPage />} />
                  <Route path="/design-studio" element={<AIDesignStudioPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
            </RouteBoundary>
          </Chrome>
        </SavedListingsProvider>
      </CartProvider>
    </BrowserRouter>
  );
}

export default App;
