import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { useAuth } from "../hooks/useAuth";
import { useCart } from "../hooks/useCart";
import {
  getCheckoutConfig,
  validateCartCoupon,
  createPaymentIntent,
  confirmOrder,
  checkout,
  createCartPaypalOrder,
  captureCartPaypalOrder,
  createCartLocalDominicaOrder,
  createCartQuoteRequest,
  emailUniformQuoteCopy,
} from "../data/repository";
import { isLiveApi } from "../lib/config";
import Button from "../components/ui/Button";
import { FormField, Input, Select, Textarea } from "../components/ui/FormField";
import { Spinner } from "../components/ui/States";
import PaypalButton from "../components/PaypalButton";
import DeliveryAddressReview from "../components/DeliveryAddressReview";
import { UsShippingStatus, UsShippingStreet, useUsShippingAddress } from "../components/UsShippingAddress";
import { readyMadeCartIssues } from "../lib/readyMadeMinimums";
import { readyMadeSockDisclosure } from "../lib/readyMadeSocks";
import { getStoredToken, getStoredUser } from "../lib/apiClient";
import ReadyMadeCheckoutRoster, { EMBROIDERED_LOGO_PRICE, EXTRA_SOCK_PRICE, INSIDE_COLLAR_PRICE, LONG_SLEEVE_PRICE, POLO_COLLAR_PRICE, SUPPORTER_JERSEY_PRICE, readyMadeExtrasStatus, readyMadeRosterStatus } from "../components/ReadyMadeCheckoutRoster";
import PrintableUniformQuote from "../components/uniform-studio/PrintableUniformQuote";
import useReadyMadeArtwork from "../hooks/useReadyMadeArtwork";
import { readyMadeArtworkIssue } from "../lib/readyMadeArtwork";
import { UNIFORM_SHIPPING_COUNTRIES, uniformShippingRate } from "../lib/uniformShipping";
import { uniformAddressRegions, validateUniformShippingAddress } from "../lib/uniformAddress";
import { formatUsd, getCurrencyDisclosure } from "../lib/currency";
import { authRedirectHref, returnPathFor } from "../lib/authReturnPath";
import { deliveryAddressSnapshot, deliveryAddressUsesPostalCode, deliveryPhoneValid } from "../lib/deliveryAddress";
import { dominicaCheckoutOptions } from "../lib/dominicaCheckout";
import { hostedOrderReference, rememberHostedCheckout, safeHostedPaymentUrl } from "../lib/hostedCheckout";
import useHostedCheckout from "../hooks/useHostedCheckout";
import { showCheckoutReceipt } from "../lib/checkoutReceipt";

let stripePromise = null;
const emptyShipping = {
  firstName: "",
  lastName: "",
  company: "",
  address1: "",
  address2: "",
  city: "",
  state: "",
  postcode: "",
  country: "US",
  phone: "",
  landmark: "",
  deliveryInstructions: "",
};
const emptyOrderContact = { name: "", email: "", phone: "", club: "", notes: "" };

function getStripe(publishableKey) {
  if (!stripePromise) stripePromise = loadStripe(publishableKey);
  return stripePromise;
}

export function cartAllowsQuoteRequest(items = []) {
  return items.length > 0 && items.every((item) => item.readyMade === true);
}

export function buildReadyMadeQuoteData({ items, extras, extrasStatus, roster, artwork, shipping, email, orderContact, useDifferentOrderContact, additionalDetails, discount, totals, quoteReference }) {
  const contact = useDifferentOrderContact
    ? { ...orderContact, notes: [orderContact.notes, additionalDetails].filter(Boolean).join("\n\n") }
    : {
        name: `${shipping.firstName || ""} ${shipping.lastName || ""}`.trim(),
        email,
        phone: shipping.phone || "",
        club: shipping.company || "",
        notes: additionalDetails || "",
      };
  const lineItems = [
    ...items.map((item) => ({ key: `product-${item.key}`, label: `${item.title}${item.variationLabel ? ` (${item.variationLabel})` : ""}`, quantity: item.qty, unitPrice: item.price, total: item.price * item.qty })),
    ...(extrasStatus.supporterQuantity > 0 ? [{ key: "supporter-jerseys", label: "Supporter Jerseys", quantity: extrasStatus.supporterQuantity, unitPrice: SUPPORTER_JERSEY_PRICE, total: extrasStatus.supporterTotal }] : []),
    ...(extrasStatus.extraSocks > 0 ? [{ key: "extra-socks", label: "Extra Socks", quantity: extrasStatus.extraSocks, unitPrice: EXTRA_SOCK_PRICE, total: extrasStatus.extraSocksTotal }] : []),
    ...(extrasStatus.poloCollarTotal > 0 ? [{ key: "polo-collars", label: "Polo Style Collars", quantity: extrasStatus.kitQuantity, unitPrice: POLO_COLLAR_PRICE, total: extrasStatus.poloCollarTotal }] : []),
    ...(extrasStatus.longSleeveTotal > 0 ? [{ key: "long-sleeves", label: "Long-Sleeve Upgrades", quantity: extrasStatus.longSleeveQuantity, unitPrice: LONG_SLEEVE_PRICE, total: extrasStatus.longSleeveTotal }] : []),
    ...(extrasStatus.embroideryTotal > 0 ? [{ key: "embroidery", label: "Embroidered Team Logos", quantity: extrasStatus.kitQuantity, unitPrice: EMBROIDERED_LOGO_PRICE, total: extrasStatus.embroideryTotal }] : []),
    ...(extrasStatus.insideCollarTotal > 0 ? [{ key: "inside-collar", label: "Inside-Collar Logo or Message", quantity: extrasStatus.kitQuantity, unitPrice: INSIDE_COLLAR_PRICE, total: extrasStatus.insideCollarTotal }] : []),
    ...(discount > 0 ? [{ key: "discount", label: "Coupon / Discount", quantity: 1, unitPrice: -discount, total: -discount }] : []),
  ];
  const categories = [...new Set(items.map((item) => String(item.uniformCategory || "Uniform")).filter(Boolean))];
  const titleCase = (value) => value.replace(/(^|\s|-)\S/g, (letter) => letter.toUpperCase());
  return {
    quoteReference,
    sourceLabel: "Ready-Made Uniform Checkout",
    templateName: items.map((item) => item.title).join(", "),
    sportLabel: categories.map(titleCase).join(", "),
    fitType: extras.fitType,
    kitType: "Ready-Made Uniform",
    collar: extras.poloCollar ? "Polo Style" : "Standard",
    sleeve: extras.mixedSleeves || extrasStatus.longSleeveQuantity > 0 ? "Short & Long" : "Short",
    logoApplication: extras.embroideredLogo ? "Embroidered" : "Sublimated",
    unitCount: extrasStatus.kitQuantity,
    roster,
    supporterCount: extrasStatus.supporterQuantity,
    orderDesignCount: items.filter((item) => item.readyMade).length,
    artworkCount: artwork.length,
    contact,
    shipping: { ...shipping, email },
    lineItems,
    totals,
  };
}

export default function CheckoutPage() {
  const {
    items,
    clearCart,
    removePurchasedItems,
    cartReady = true,
    readyMadeRoster,
    setReadyMadeRoster,
    readyMadeExtras,
    setReadyMadeExtras,
    readyMadeDraftEntry,
    setReadyMadeDraftEntry,
    rosterDraftReady = true,
    rosterDraftSaving = false,
    rosterDraftStorageAvailable = true,
  } = useCart();
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const checkoutScope = isAuthenticated ? `account:${getStoredUser()?.id || ""}` : "guest";
  const hosted = useHostedCheckout(checkoutScope, cartReady, removePurchasedItems);
  const [config, setConfig] = useState(null);
  const [email, setEmail] = useState("");
  const [shipping, setShipping] = useState(emptyShipping);
  const [cardCheckout, setCardCheckout] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [fallingBack, setFallingBack] = useState(false);
  const startingHosted = useRef(false);
  const [startingEmbeddedCheckout, setStartingEmbeddedCheckout] = useState(false);
  const [startingPaypalCheckout, setStartingPaypalCheckout] = useState(false);
  const [placingLocalOrder, setPlacingLocalOrder] = useState(false);
  const [pickupRequested, setPickupRequested] = useState(false);
  const [couponInput, setCouponInput] = useState("");
  const [couponRequest, setCouponRequest] = useState(null);
  const [couponResult, setCouponResult] = useState(null);
  const [couponError, setCouponError] = useState("");
  const [requestingQuote, setRequestingQuote] = useState(false);
  const [useDifferentOrderContact, setUseDifferentOrderContact] = useState(false);
  const [orderContact, setOrderContact] = useState(emptyOrderContact);
  const [additionalDetails, setAdditionalDetails] = useState("");
  const requestedCheckoutStep = new URLSearchParams(location.search).get("step") === "review" ? "review" : "roster";
  const setCheckoutStep = (step) => navigate(returnPathFor(location, { step }), { replace: true });
  const [guestCheckoutSelected, setGuestCheckoutSelected] = useState(false);
  const [shippingAddressOpen, setShippingAddressOpen] = useState(true);
  const firstNameRef = useRef(null);
  const [shippingValidationAttempted, setShippingValidationAttempted] = useState(false);
  const [deliveryValidationAttempted, setDeliveryValidationAttempted] = useState(false);
  const [confirmedDeliveryAddress, setConfirmedDeliveryAddress] = useState("");
  const [showReadyMadeQuote, setShowReadyMadeQuote] = useState(false);
  const [emailingReadyMadeQuote, setEmailingReadyMadeQuote] = useState(false);
  const [readyMadeQuoteEmailStatus, setReadyMadeQuoteEmailStatus] = useState(null);

  const productTotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const minimumIssues = readyMadeCartIssues(items);
  const hasReadyMadeDesigns = items.some((item) => item.readyMade);
  const needsShipping = hasReadyMadeDesigns || items.some((item) => item.needsShipping !== false);
  const dominicaOptions = dominicaCheckoutOptions(items, shipping.country);
  const pickupSelected = dominicaOptions.pickup && pickupRequested;
  const canPayInPerson = dominicaOptions.payInPerson && (!needsShipping || pickupSelected);
  const canRequestQuote = cartAllowsQuoteRequest(items);
  const readyMadeItemKeys = items.filter((item) => item.readyMade).map((item) => item.key).sort().join("|");
  const { files: readyMadeArtwork, setFiles: setReadyMadeArtwork, ready: artworkReady, storageError: artworkStorageError } = useReadyMadeArtwork(readyMadeItemKeys);
  const artworkError = readyMadeArtworkIssue(readyMadeArtwork, items.filter((item) => item.readyMade));
  const isGuestShopCheckout = !isAuthenticated && !hasReadyMadeDesigns;
  const showGuestChoice = isGuestShopCheckout && !guestCheckoutSelected;
  const uniformAccountToken = hasReadyMadeDesigns && isAuthenticated ? getStoredToken() : null;
  const accountRequired = hasReadyMadeDesigns && !uniformAccountToken;
  const cartKey = JSON.stringify(items.map(({ slug, variationId, qty }) => ({ slug, variationId, qty })));
  const appliedCoupon = couponResult?.cartKey === cartKey && couponResult.request === couponRequest ? couponResult : null;
  const couponLoading = Boolean(couponRequest && !appliedCoupon);
  const activeCardCheckout = !accountRequired && cardCheckout?.uniformAccountToken === uniformAccountToken
    && cardCheckout.cartKey === cartKey && cardCheckout.coupon === appliedCoupon
    ? cardCheckout
    : null;
  const extrasStatus = readyMadeExtrasStatus(items, readyMadeExtras, readyMadeRoster);
  const rosterValid = readyMadeRosterStatus(items, readyMadeRoster).valid;
  const needsRosterReview = hasReadyMadeDesigns && rosterDraftReady && requestedCheckoutStep === "review"
    && (!rosterValid || !extrasStatus.fitValid || !extrasStatus.socksValid || !extrasStatus.insideCollarValid);
  const checkoutStep = needsRosterReview ? "roster" : requestedCheckoutStep;
  const checkoutReturnPath = returnPathFor(location, hasReadyMadeDesigns ? { step: checkoutStep } : {});
  const signInHref = authRedirectHref("login", checkoutReturnPath);
  const extrasTotal = extrasStatus.supporterTotal + extrasStatus.extraSocksTotal + extrasStatus.productionTotal;
  const total = productTotal + extrasTotal;
  const readyMadeShippingUnits = items.filter((item) => item.readyMade).reduce((sum, item) => sum + Math.max(0, Number(item.qty) || 0), 0) + extrasStatus.supporterQuantity;
  const readyMadeShippingRate = hasReadyMadeDesigns ? uniformShippingRate(shipping.country, readyMadeShippingUnits, "shipping", "ready-made") : null;
  const shippingCost = pickupSelected ? 0 : Number(readyMadeShippingRate?.amount || 0);
  const orderTotal = total + shippingCost;
  const discount = Math.min(total, Number(appliedCoupon?.discount) || 0);
  const discountedOrderTotal = Math.max(0, orderTotal - discount);
  const couponCode = appliedCoupon?.code || "";
  const orderContext = hasReadyMadeDesigns ? {
    readyMadeRoster,
    readyMadeExtras: { ...readyMadeExtras, supporterJerseys: extrasStatus.supporterJerseys },
    readyMadeOrderContact: { enabled: useDifferentOrderContact, ...orderContact },
    readyMadeAdditionalDetails: additionalDetails,
    readyMadeArtwork,
  } : {};
  const checkoutOrderContext = { ...orderContext, couponCode };
  const supportedUsRegions = config?.usAddressVerification?.required ? config.usAddressVerification.regions : undefined;
  const deliveryAddressReviewEnabled = needsShipping && config?.deliveryAddressConfirmation === true;
  const readyMadeAddressValidation = validateUniformShippingAddress(shipping, supportedUsRegions);
  const addressRegions = uniformAddressRegions(shipping.country, supportedUsRegions);
  const postalCodeVisible = !deliveryAddressReviewEnabled || deliveryAddressUsesPostalCode(shipping.country);
  const deliveryContactValid = deliveryPhoneValid(shipping.phone);
  const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const shippingFieldErrors = {
    firstName: hasReadyMadeDesigns ? readyMadeAddressValidation.errors.firstName : (!shipping.firstName.trim() ? "Enter the recipient’s first name." : ""),
    lastName: hasReadyMadeDesigns ? readyMadeAddressValidation.errors.lastName : (!shipping.lastName.trim() ? "Enter the recipient’s last name." : ""),
    address1: hasReadyMadeDesigns ? readyMadeAddressValidation.errors.address1 : (!shipping.address1.trim() ? "Enter the street address." : ""),
    city: hasReadyMadeDesigns ? readyMadeAddressValidation.errors.city : (!shipping.city.trim() ? "Enter the city." : ""),
    state: addressRegions.length ? (hasReadyMadeDesigns ? readyMadeAddressValidation.errors.state : (!shipping.state.trim() ? "Choose a region." : "")) : "",
    postcode: addressRegions.length ? (hasReadyMadeDesigns ? readyMadeAddressValidation.errors.postcode : (!shipping.postcode.trim() ? "Enter the postal code." : "")) : "",
    phone: deliveryAddressReviewEnabled && !deliveryContactValid ? "Enter a valid phone number for delivery." : "",
    email: emailValid ? "" : "Enter a valid email address.",
  };
  const recipientComplete = Boolean(shipping.firstName.trim() && shipping.lastName.trim());
  const standardShippingComplete = recipientComplete && (!needsShipping || Boolean(shipping.address1.trim() && shipping.city.trim() && (shipping.country !== "US" || (shipping.state.trim() && shipping.postcode.trim()))));
  const orderContactValid = !useDifferentOrderContact || Boolean(
    orderContact.name.trim().length > 1 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(orderContact.email.trim()),
  );
  const shippingDetailsComplete = emailValid && orderContactValid && (hasReadyMadeDesigns ? readyMadeAddressValidation.valid : standardShippingComplete);
  const addressVerification = useUsShippingAddress({
    shipping,
    setShipping,
    config: config?.usAddressVerification,
    email,
    active: needsShipping && (!hasReadyMadeDesigns || checkoutStep === "review"),
    storageKey: "shop",
  });
  const shippingComplete = shippingDetailsComplete && addressVerification.canShip;
  const deliveryAddress = deliveryAddressSnapshot(shipping, email);
  const deliveryAddressKey = JSON.stringify(deliveryAddress);
  const deliveryAddressComplete = shippingComplete && deliveryContactValid;
  const deliveryAddressConfirmed = deliveryAddressComplete && confirmedDeliveryAddress === deliveryAddressKey;
  const deliveryConfirmationRequired = deliveryAddressReviewEnabled && !deliveryAddressConfirmed;
  const { email: deliveryEmail, ...deliveryShipping } = deliveryAddress;
  const { landmark, deliveryInstructions, ...standardShipping } = shipping;
  const checkoutEmail = deliveryAddressReviewEnabled ? deliveryEmail : email;
  const checkoutShipping = deliveryAddressReviewEnabled
    ? { ...deliveryShipping, addressConfirmed: deliveryAddressConfirmed }
    : standardShipping;
  const orderStarting = couponLoading || startingEmbeddedCheckout || startingPaypalCheckout || fallingBack || placingLocalOrder || requestingQuote;
  const orderActionsDisabled = accountRequired || !isLiveApi || orderStarting;
  const readyMadeQuoteReference = useMemo(() => `C767-RM-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${String(items[0]?.slug || items[0]?.key || "DRAFT").replace(/[^a-z0-9]/gi, "").slice(0, 6).toUpperCase() || "DRAFT"}`, [readyMadeItemKeys]);
  const readyMadeQuoteData = buildReadyMadeQuoteData({
    items: items.filter((item) => item.readyMade),
    extras: readyMadeExtras,
    extrasStatus,
    roster: readyMadeRoster,
    artwork: readyMadeArtwork,
    shipping,
    email,
    orderContact,
    useDifferentOrderContact,
    additionalDetails,
    discount,
    totals: {
      subtotal: Math.max(0, total - discount),
      tax: 0,
      shipping: shippingCost,
      shippingLabel: readyMadeShippingRate?.label || "Shipping",
      total: discountedOrderTotal,
    },
    quoteReference: readyMadeQuoteReference,
  });

  const updateShipping = (field) => (event) => {
    const value = event.target.value;
    if (field === "country") setPickupRequested(false);
    setShipping((current) => field === "country" ? { ...current, country: value, state: "", postcode: "" } : { ...current, [field]: value });
  };

  useEffect(() => {
    // Repairing a restored roster should still require the customer's Continue action.
    if (needsRosterReview && !loading) navigate(returnPathFor(location, { step: "roster" }), { replace: true });
  }, [needsRosterReview, loading, location, navigate]);

  useEffect(() => {
    // Verification, suggestions and manual edits can all update the address.
    setConfirmedDeliveryAddress((previous) => previous === deliveryAddressKey ? previous : "");
  }, [deliveryAddressKey]);

  useEffect(() => {
    const firstName = firstNameRef.current;
    if (guestCheckoutSelected && firstName) {
      firstName.focus({ preventScroll: true });
      firstName.scrollIntoView({ block: "center" });
    }
  }, [guestCheckoutSelected]);

  const continueAsGuest = () => {
    setShippingAddressOpen(true);
    setGuestCheckoutSelected(true);
  };

  const requireShipping = ({ delivery = false, confirmation = false } = {}) => {
    if (accountRequired) {
      setError("Sign in or create an account to continue with your uniform order.");
      return false;
    }
    if (minimumIssues.length) {
      setError(minimumIssues.map((issue) => issue.message).join(" "));
      return false;
    }
    if (hasReadyMadeDesigns && (!artworkReady || artworkError)) {
      setError(artworkError || "Please wait for your attached artwork to load.");
      return false;
    }
    if (hasReadyMadeDesigns && readyMadeArtwork.length && config?.readyMadeArtwork !== true) {
      setError("Checkout is not ready to accept artwork yet. Your files are kept in this tab; please try again shortly.");
      return false;
    }
    if (shippingComplete && (!delivery || deliveryContactValid)) {
      if (!confirmation || deliveryAddressConfirmed) return true;
      setError("Confirm the delivery address before continuing.");
      return false;
    }
    setShippingValidationAttempted(true);
    if (delivery) setDeliveryValidationAttempted(true);
    setShippingAddressOpen(true);
    if (shippingComplete && delivery && !deliveryContactValid) {
      setError(shippingFieldErrors.phone);
    } else if (shippingDetailsComplete) {
      setError("Complete U.S. shipping address verification before continuing.");
    } else if (!needsShipping) {
      setError("Enter your name and a valid email address.");
    } else {
      setError(useDifferentOrderContact && !orderContactValid ? "Enter the order contact name and a valid email address." : "Enter your email and complete every required shipping-address field.");
    }
    return false;
  };

  const requireCheckoutShipping = () => requireShipping({ delivery: deliveryAddressReviewEnabled, confirmation: deliveryAddressReviewEnabled });

  const confirmDeliveryAddress = () => {
    if (!requireShipping({ delivery: true })) return;
    setConfirmedDeliveryAddress(deliveryAddressKey);
    setError(null);
  };

  const openReadyMadeQuote = () => {
    if (!requireShipping()) return;
    setReadyMadeQuoteEmailStatus(null);
    setShowReadyMadeQuote(true);
  };

  const emailReadyMadeQuote = async () => {
    if (!requireShipping()) return;
    setEmailingReadyMadeQuote(true);
    setReadyMadeQuoteEmailStatus(null);
    try {
      const result = await emailUniformQuoteCopy({
        quoteReference: readyMadeQuoteData.quoteReference,
        contact: readyMadeQuoteData.contact,
        shipping: readyMadeQuoteData.shipping,
        details: {
          sourceLabel: readyMadeQuoteData.sourceLabel,
          templateName: readyMadeQuoteData.templateName,
          sportLabel: readyMadeQuoteData.sportLabel,
          fitType: readyMadeQuoteData.fitType,
          kitType: readyMadeQuoteData.kitType,
          collar: readyMadeQuoteData.collar,
          sleeve: readyMadeQuoteData.sleeve,
          logoApplication: readyMadeQuoteData.logoApplication,
          unitCount: readyMadeQuoteData.unitCount,
          supporterCount: readyMadeQuoteData.supporterCount,
          orderDesignCount: readyMadeQuoteData.orderDesignCount,
          artworkCount: readyMadeQuoteData.artworkCount,
          rosterLineCount: readyMadeQuoteData.roster.length,
        },
        lineItems: readyMadeQuoteData.lineItems,
        totals: readyMadeQuoteData.totals,
      });
      setReadyMadeQuoteEmailStatus({ type: "success", message: result?.demo ? "Preview successful. The live site will email the official quote PDF to support@connect767.com." : (result?.message || "Official quote emailed to support@connect767.com with the PDF attached.") });
    } catch (err) {
      setReadyMadeQuoteEmailStatus({ type: "error", message: err.message || "The quote could not be emailed. Please try again." });
    } finally {
      setEmailingReadyMadeQuote(false);
    }
  };

  useEffect(() => {
    getCheckoutConfig()
      .then(setConfig)
      .catch(() => setConfig({ stripeEnabled: false, stripePublishableKey: "" }))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const restorePaymentHandoff = (event) => {
      if (!event.persisted) return;
      startingHosted.current = false;
      setFallingBack(false);
    };
    window.addEventListener("pageshow", restorePaymentHandoff);
    return () => window.removeEventListener("pageshow", restorePaymentHandoff);
  }, []);

  useEffect(() => {
    const currentKeys = new Set(readyMadeItemKeys.split("|").filter(Boolean));
    setReadyMadeRoster((current) => current.filter((row) => currentKeys.has(row.productKey)));
  }, [readyMadeItemKeys]);

  // Never display a discount or start a payment for a different basket.
  useEffect(() => {
    if (!couponRequest || cartKey === "[]") return;
    let active = true;
    validateCartCoupon(JSON.parse(cartKey), couponRequest.code, couponRequest.email).then((result) => {
      if (!active) return;
      setCouponResult({ ...result, cartKey, request: couponRequest });
      setCouponInput(result.code || couponRequest.code);
    }).catch((err) => {
      if (!active) return;
      setCouponRequest(null);
      setCouponError(err.message || "That coupon code could not be applied.");
    });
    return () => { active = false; };
  }, [couponRequest, cartKey]);

  const applyCoupon = () => {
    const code = couponInput.trim();
    if (!code) {
      setCouponError("Enter a coupon or discount code.");
      return;
    }
    setCouponError("");
    setCouponRequest({ code: code.toUpperCase(), email });
  };

  const removeCoupon = () => {
    setCouponRequest(null);
    setCouponResult(null);
    setCouponInput("");
    setCouponError("");
  };

  const startEmbeddedCheckout = async () => {
    if (orderStarting || !requireCheckoutShipping()) return;
    setStartingEmbeddedCheckout(true);
    setError(null);
    try {
      const result = await createPaymentIntent(items, checkoutEmail, checkoutShipping, checkoutOrderContext);
      if (!result?.orderId || !result.clientSecret || !result.accessToken) {
        throw new Error("Card checkout is unavailable. Please try again or choose another payment method.");
      }
      setCardCheckout({ ...result, uniformAccountToken, cartKey, coupon: appliedCoupon });
    } catch (err) {
      setError(err.message || "Couldn't start checkout. Please try again.");
    } finally {
      setStartingEmbeddedCheckout(false);
    }
  };

  const useWooCommerceFallback = async () => {
    if (startingHosted.current || hosted.attempt || orderStarting || !requireCheckoutShipping()) return;
    startingHosted.current = true;
    setFallingBack(true);
    setError(null);
    try {
      const result = await checkout(items, checkoutEmail, checkoutShipping, checkoutOrderContext);
      const paymentUrl = safeHostedPaymentUrl(result.checkoutUrl);
      if (!paymentUrl) throw new Error("The checkout link was unavailable. Please try again.");
      const reference = hostedOrderReference(result.orderId, result.accessToken);
      if (reference) rememberHostedCheckout(reference, checkoutScope, items);
      window.location.assign(paymentUrl);
    } catch (err) {
      setError(err.message || "Couldn't start checkout. Please try again.");
      startingHosted.current = false;
      setFallingBack(false);
    }
  };

  const placeLocalDominicaOrder = async () => {
    if (orderActionsDisabled || !canPayInPerson || !requireShipping()) return;
    setPlacingLocalOrder(true);
    setError(null);
    try {
      const result = await createCartLocalDominicaOrder(items, email, standardShipping, checkoutOrderContext);
      showCheckoutReceipt(navigate, result, "local-dominica");
      clearCart();
    } catch (err) {
      setError(err.message || "Couldn't reserve this order for local payment.");
      setPlacingLocalOrder(false);
    }
  };

  const requestQuote = async () => {
    if (orderStarting || !canRequestQuote || !requireCheckoutShipping()) return;
    setRequestingQuote(true);
    setError(null);
    try {
      const result = await createCartQuoteRequest(items, checkoutEmail, checkoutShipping, checkoutOrderContext);
      showCheckoutReceipt(navigate, result, "quote");
      clearCart();
    } catch (err) {
      setError(err.message || "Couldn't submit this quote request.");
      setRequestingQuote(false);
    }
  };

  if (hosted.attempt) return <HostedPaymentReturn hosted={hosted} />;

  if (items.length === 0) {
    return (
      <div className="pt-16 md:pt-20 min-h-[60vh] flex items-center justify-center px-4 text-center">
        <div>
          {hosted.notice && <p role="status" className="mb-3 text-sm text-foreground-700">{hosted.notice}</p>}
          <p className="text-foreground-600 mb-4">Your cart is empty.</p>
          <Button to="/shop" variant="primary">
            Back to shop
          </Button>
        </div>
      </div>
    );
  }

  if (loading || (hasReadyMadeDesigns && !rosterDraftReady)) return <Spinner className="pt-16 md:pt-20 min-h-[60vh]" />;

  return (
    <div className="pt-16 md:pt-20">
      <div className="w-full px-4 md:px-8 lg:px-12 pt-10 pb-[calc(7rem+env(safe-area-inset-bottom))] lg:pb-10 max-w-2xl mx-auto">
        <h1 className="font-heading text-3xl font-light text-foreground-950 mb-6">Checkout</h1>
        {hosted.notice && <p role="status" className="mb-4 rounded-xl border border-primary-200 bg-primary-50 p-3 text-sm text-primary-900">{hosted.notice}</p>}

        {hasReadyMadeDesigns && (
          <div aria-label="Ready-made checkout progress" className="mb-6 grid grid-cols-2 gap-2 rounded-2xl border border-background-200 bg-background-50 p-2">
            <button type="button" onClick={() => setCheckoutStep("roster")} className={`rounded-xl px-3 py-3 text-left ${checkoutStep === "roster" ? "bg-primary-700 text-white" : "bg-background-100 text-foreground-600"}`}>
              <span className="block font-label text-[9px] font-bold uppercase tracking-widest opacity-70">Step 2</span>
              <span className="text-sm font-bold">Team Roster</span>
            </button>
            <div className={`rounded-xl px-3 py-3 ${checkoutStep === "review" ? "bg-primary-700 text-white" : "bg-background-100 text-foreground-500"}`}>
              <span className="block font-label text-[9px] font-bold uppercase tracking-widest opacity-70">Step 3</span>
              <span className="text-sm font-bold">Review &amp; Checkout</span>
            </div>
          </div>
        )}

        {accountRequired ? (
          <div role="alert" className="mb-6 rounded-xl border border-accent-300 bg-accent-50 p-4 text-sm text-accent-950">
            <p className="font-bold">Account required</p>
            <p className="mt-1 text-xs leading-relaxed">Sign in or create a buyer account to continue your uniform order. Your cart and saved roster will be here when you return.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button to={signInHref} variant="primary">Sign In</Button>
              <Button to={authRedirectHref("register", checkoutReturnPath)} variant="secondary">Create Account</Button>
            </div>
          </div>
        ) : isGuestShopCheckout && !activeCardCheckout && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-background-200 bg-background-50 px-4 py-3 text-sm">
            {showGuestChoice ? (
              <>
                <p className="font-semibold text-foreground-950">Guest checkout</p>
                <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                  <Button type="button" className="min-h-11 flex-1 sm:flex-none" onClick={continueAsGuest} disabled={orderStarting}>Continue as Guest</Button>
                  <Button to={signInHref} variant="outline" className="min-h-11">Sign In</Button>
                </div>
              </>
            ) : (
              <>
                <p role="status" className="flex items-center gap-2 font-semibold text-primary-800">
                  <i className="ri-check-line" aria-hidden="true" />
                  Checking out as a guest
                </p>
                <Button to={signInHref} variant="ghost" className="min-h-11">Sign In</Button>
              </>
            )}
          </div>
        )}

        {minimumIssues.length > 0 && (
          <div role="alert" className="mb-6 rounded-xl border border-accent-200 bg-accent-50 p-4 text-sm text-accent-900">
            <p className="font-bold">Ready-made order minimum not met</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed">
              {minimumIssues.map((issue) => <li key={`${issue.category}-${issue.message}`}>{issue.message}</li>)}
            </ul>
            <Button to="/shop?category=ready-made-designs" variant="secondary" className="mt-4 max-w-full whitespace-normal! text-center">Return to Pre-Design Uniforms</Button>
          </div>
        )}

        {hasReadyMadeDesigns && !rosterDraftStorageAvailable && (
          <p role="status" className="mb-4 rounded-xl bg-accent-50 px-4 py-3 text-sm text-accent-900">This browser could not securely save your roster. Keep this tab open to keep your progress.</p>
        )}

        {hasReadyMadeDesigns && rosterDraftStorageAvailable && (readyMadeRoster.length > 0 || readyMadeDraftEntry || Object.keys(readyMadeExtras).length > 0) && (
          <p role="status" className="mb-3 text-xs text-foreground-600">
            {rosterDraftSaving ? "Saving your roster draft…" : "Roster draft saved on this device."}
          </p>
        )}

        {hasReadyMadeDesigns && checkoutStep === "roster" && (
          <ReadyMadeCheckoutRoster items={items} roster={readyMadeRoster} setRoster={setReadyMadeRoster} extras={readyMadeExtras} setExtras={setReadyMadeExtras} draftEntry={readyMadeDraftEntry} setDraftEntry={setReadyMadeDraftEntry} artwork={readyMadeArtwork} setArtwork={setReadyMadeArtwork} artworkReady={artworkReady} artworkStorageError={artworkStorageError} validateOnMount={needsRosterReview} onContinue={() => setCheckoutStep("review")} />
        )}

        {hasReadyMadeDesigns && checkoutStep === "review" && readyMadeRoster.length > 0 && (
          <div className="mb-6 rounded-xl border border-primary-200 bg-primary-50 p-4 text-sm">
            <div className="flex items-center justify-between gap-3"><div><p className="font-bold text-primary-950">Team Roster Confirmed</p><p className="mt-1 text-xs text-primary-800">{readyMadeRoster.length} roster row{readyMadeRoster.length === 1 ? "" : "s"}{extrasStatus.supporterQuantity ? ` · ${extrasStatus.supporterQuantity} supporter jerseys` : ""}{extrasStatus.requiredSocks ? ` · ${extrasStatus.socksQuantity} socks` : ""} saved with this order.</p></div><Button type="button" variant="secondary" size="sm" onClick={() => setCheckoutStep("roster")}>Edit Roster</Button></div>
            {readyMadeArtwork.length > 0 && <div className="mt-3 border-t border-primary-200 pt-3"><strong className="text-xs text-primary-950">Team Logo, Sponsors or Other Files · {readyMadeArtwork.length} file{readyMadeArtwork.length === 1 ? "" : "s"}</strong><ul className="mt-2 space-y-2 text-xs text-primary-900">{readyMadeArtwork.map((file) => <li key={file.id} className="break-words"><span className="font-semibold">{file.kind === "team" ? "Team Logo" : file.kind === "sponsor" ? "Sponsor" : "Other File"}: {file.name}</span>{file.notes && <span className="mt-0.5 block text-primary-800">{file.notes}</span>}</li>)}</ul></div>}
          </div>
        )}

        {(!hasReadyMadeDesigns || checkoutStep === "review") && <div className="rounded-xl border border-background-200/70 bg-background-50 p-5 mb-6">
          {items.map((item) => (
            <div key={item.key} className="flex items-start justify-between gap-4 py-1.5 text-sm">
              <span className="min-w-0 text-foreground-700 [overflow-wrap:anywhere]">
                <span className="block">{item.title} {item.variationLabel && `(${item.variationLabel})`} × {item.qty}</span>
                <span className="block text-[11px] text-foreground-500">{formatUsd(item.price)} per {item.readyMade ? "kit" : "unit"}</span>
                {item.readyMade && item.uniformKitContents && <span className="block text-xs text-foreground-600">{item.uniformKitContents}</span>}
                {item.readyMade && (item.uniformKitContents || item.uniformSocksIncluded != null) && (
                  <span className="block text-xs text-foreground-600">{readyMadeSockDisclosure(item)}</span>
                )}
                {item.readyMade && item.productionTimeline && <span className="block text-xs text-foreground-600">{item.productionTimeline}</span>}
              </span>
              <span className="font-semibold text-foreground-950">
                {formatUsd(item.price * item.qty)}
              </span>
            </div>
          ))}
          {extrasStatus.supporterQuantity > 0 && <CheckoutLineItem label="Supporter Jerseys" quantity={extrasStatus.supporterQuantity} unitPrice={15} total={extrasStatus.supporterTotal} />}
          {extrasStatus.extraSocks > 0 && <CheckoutLineItem label="Extra Socks" quantity={extrasStatus.extraSocks} unitPrice={5} total={extrasStatus.extraSocksTotal} />}
          {extrasStatus.poloCollarTotal > 0 && <CheckoutLineItem label="Polo Style Collars" quantity={extrasStatus.kitQuantity} unitPrice={2} total={extrasStatus.poloCollarTotal} />}
          {extrasStatus.longSleeveTotal > 0 && <CheckoutLineItem label="Long-Sleeve Upgrades" quantity={extrasStatus.longSleeveQuantity} unitPrice={2} total={extrasStatus.longSleeveTotal} />}
          {extrasStatus.embroideryTotal > 0 && <CheckoutLineItem label="Embroidered Team Logos" quantity={extrasStatus.kitQuantity} unitPrice={1.5} total={extrasStatus.embroideryTotal} />}
          {extrasStatus.insideCollarTotal > 0 && <CheckoutLineItem label="Inside-Collar Logo or Message" quantity={extrasStatus.kitQuantity} unitPrice={1} total={extrasStatus.insideCollarTotal} />}
          <div className="flex justify-between text-base font-semibold pt-3 mt-2 border-t border-background-200/70">
            <span>Subtotal</span>
            <span>{formatUsd(total)}</span>
          </div>
          <div className="mt-4 border-t border-background-200/70 pt-4">
            <label htmlFor="checkout-coupon" className="mb-1.5 block text-sm font-semibold text-foreground-800">Coupon / discount code</label>
            <div className="flex gap-2">
              <Input
                id="checkout-coupon"
                value={couponInput}
                onChange={(event) => { setCouponInput(event.target.value.toUpperCase()); setCouponError(""); }}
                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); applyCoupon(); } }}
                placeholder="Enter code"
                autoComplete="off"
                disabled={couponLoading}
                aria-describedby="checkout-coupon-message"
                className="min-w-0 flex-1"
              />
              <Button type="button" variant="secondary" onClick={applyCoupon} disabled={couponLoading || !couponInput.trim()}>{couponLoading ? "Applying…" : "Apply"}</Button>
            </div>
            {couponError && <p id="checkout-coupon-message" className="mt-2 text-xs font-label text-red-600">{couponError}</p>}
            {appliedCoupon && <div id="checkout-coupon-message" className="mt-2 flex items-center justify-between gap-3 text-xs font-label text-primary-800"><span><i className="ri-checkbox-circle-fill mr-1" />{appliedCoupon.code} applied</span><button type="button" onClick={removeCoupon} className="font-semibold underline underline-offset-2 hover:text-primary-950">Remove</button></div>}
          </div>
          {appliedCoupon && <div className="mt-3 flex justify-between text-sm font-semibold text-primary-800"><span>Discount</span><span>-{formatUsd(discount)}</span></div>}
          {(pickupSelected || (hasReadyMadeDesigns && readyMadeShippingRate)) && <div className="flex items-start justify-between gap-4 py-2 text-sm text-foreground-700">
            <span className="min-w-0">
              <span className="block">{pickupSelected ? "Local pickup" : "Shipping"}</span>
              {!pickupSelected && <span className="block text-[11px] text-foreground-500">{readyMadeShippingRate.zoneLabel}{readyMadeShippingRate.rangeLabel ? ` · ${readyMadeShippingRate.rangeLabel}` : ""}</span>}
            </span>
            <span className="shrink-0 font-semibold text-foreground-950">{formatUsd(shippingCost)}</span>
          </div>}
          <div className="flex justify-between border-t border-background-200/70 pt-3 text-lg font-bold text-foreground-950">
            <span>Order Total</span>
            <span>{formatUsd(discountedOrderTotal)}</span>
          </div>
          {hasReadyMadeDesigns && !pickupSelected && (
            <button type="button" onClick={openReadyMadeQuote} disabled={accountRequired} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-primary-300 bg-white px-4 py-3 text-sm font-bold text-primary-800 transition hover:border-primary-500 hover:bg-primary-50 disabled:opacity-50">
              <i className="ri-printer-line" aria-hidden="true" />
              Generate Official Quote
            </button>
          )}
          <p className="mt-2 text-right text-[11px] font-semibold text-primary-700">{getCurrencyDisclosure()}</p>
          {needsShipping && !readyMadeShippingRate && !pickupSelected && <p className="mt-2 text-xs text-foreground-500 font-label">Shipping is calculated from the delivery address and included before payment.</p>}
          {hasReadyMadeDesigns && <label className="mt-4 block border-t border-background-200 pt-4 text-xs font-semibold text-foreground-800">
            Any Additional Details
            <Textarea rows={3} maxLength={2000} className="mt-2" aria-label="Any additional details" placeholder="Add production, delivery or order details…" value={additionalDetails} onChange={(event) => setAdditionalDetails(event.target.value)} />
            <span className="mt-1 block text-[10px] font-normal text-foreground-500">Optional · {additionalDetails.length}/2000 characters</span>
          </label>}
          {hasReadyMadeDesigns && <div role="note" className="mt-4 flex items-start gap-2 border-t border-background-200 pt-4 text-xs font-semibold text-foreground-800">
            <i className="ri-information-line mt-0.5 shrink-0 text-primary-700" aria-hidden="true" />
            <span>Custom &amp; Predesign Uniforms are non-refundable</span>
          </div>}
        </div>}

        <PrintableUniformQuote
          open={showReadyMadeQuote}
          onClose={() => setShowReadyMadeQuote(false)}
          onEmail={emailReadyMadeQuote}
          emailing={emailingReadyMadeQuote}
          emailStatus={readyMadeQuoteEmailStatus}
          {...readyMadeQuoteData}
        />

        {error && (
          <div role="alert" className="mb-4 px-3.5 py-2.5 rounded-lg bg-accent-50 border border-accent-200 text-sm text-accent-700">
            {error}
          </div>
        )}

        {!isLiveApi && (
          <p className="text-sm text-foreground-500 font-label mb-4">
            Checkout requires a connected WordPress/WooCommerce backend.
          </p>
        )}

        {!showGuestChoice && (!hasReadyMadeDesigns || checkoutStep === "review") && (!activeCardCheckout ? (
          <>
            <div className="rounded-xl border border-background-200/70 bg-background-50 mb-6">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-4 rounded-xl p-5 text-left transition-colors hover:bg-background-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500"
                aria-expanded={shippingAddressOpen}
                aria-controls="checkout-shipping-address"
                onClick={() => setShippingAddressOpen((open) => !open)}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <i className={`${needsShipping ? "ri-truck-line" : "ri-user-line"} shrink-0 text-primary-700`} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block font-heading text-xl font-medium text-foreground-950">{needsShipping ? "Shipping Address" : "Contact Information"}</span>
                    {!shippingAddressOpen && needsShipping && shipping.address1 && <span className="mt-0.5 block truncate text-xs font-normal text-foreground-500">{[shipping.firstName, shipping.lastName, shipping.address1, shipping.city].filter(Boolean).join(" · ")}</span>}
                  </span>
                </span>
                <i className={`${shippingAddressOpen ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} shrink-0 text-xl text-primary-700`} aria-hidden="true" />
              </button>

              {shippingAddressOpen && <fieldset id="checkout-shipping-address" disabled={orderStarting} className="min-w-0 border-t border-background-200/70 px-4 pb-5 pt-4 sm:px-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="First name" htmlFor="shipping-first-name" required error={shippingValidationAttempted ? shippingFieldErrors.firstName : ""}>
                  <Input ref={firstNameRef} id="shipping-first-name" name="shipping-first-name" autoComplete="shipping given-name" value={shipping.firstName} onChange={updateShipping("firstName")} required error={shippingValidationAttempted && Boolean(shippingFieldErrors.firstName)} />
                </FormField>
                <FormField label="Last name" htmlFor="shipping-last-name" required error={shippingValidationAttempted ? shippingFieldErrors.lastName : ""}>
                  <Input id="shipping-last-name" name="shipping-last-name" autoComplete="shipping family-name" value={shipping.lastName} onChange={updateShipping("lastName")} required error={shippingValidationAttempted && Boolean(shippingFieldErrors.lastName)} />
                </FormField>
                <div className="sm:col-span-2">
                  <FormField label="Company" htmlFor="shipping-company" hint="Optional">
                    <Input id="shipping-company" name="shipping-company" autoComplete="shipping organization" value={shipping.company} onChange={updateShipping("company")} />
                  </FormField>
                </div>
                {needsShipping && <>
                  <div className="sm:col-span-2">
                    <FormField label="Street address" htmlFor="shipping-address-1" required error={shippingValidationAttempted ? shippingFieldErrors.address1 : ""}>
                      <UsShippingStreet verification={addressVerification} id="shipping-address-1" name="shipping-address-1" autoComplete="shipping address-line1" value={shipping.address1} onChange={updateShipping("address1")} required error={shippingValidationAttempted && Boolean(shippingFieldErrors.address1)} />
                    </FormField>
                  </div>
                  <div className="sm:col-span-2">
                    <FormField label="Apartment, suite or unit" htmlFor="shipping-address-2" hint="Optional">
                      <Input id="shipping-address-2" name="shipping-address-2" autoComplete="shipping address-line2" value={shipping.address2} onChange={updateShipping("address2")} />
                    </FormField>
                  </div>
                  <FormField label={deliveryAddressReviewEnabled && shipping.country === "DM" ? "Town / community" : "City"} htmlFor="shipping-city" required error={shippingValidationAttempted ? shippingFieldErrors.city : ""}>
                    <Input id="shipping-city" name="shipping-city" autoComplete="shipping address-level2" value={shipping.city} onChange={updateShipping("city")} required error={shippingValidationAttempted && Boolean(shippingFieldErrors.city)} />
                  </FormField>
                  <FormField label={shipping.country === "CA" ? "Province / territory" : addressRegions.length ? "State" : "Region / parish"} htmlFor="shipping-state" hint={addressRegions.length ? undefined : "Optional"} required={addressRegions.length > 0} error={shippingValidationAttempted ? shippingFieldErrors.state : ""}>
                    {addressRegions.length ? <Select id="shipping-state" name="shipping-state" autoComplete="shipping address-level1" value={shipping.state} onChange={updateShipping("state")} required error={shippingValidationAttempted && Boolean(shippingFieldErrors.state)}><option value="">Choose a region</option>{addressRegions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</Select> : <Input id="shipping-state" name="shipping-state" autoComplete="shipping address-level1" value={shipping.state} onChange={updateShipping("state")} />}
                  </FormField>
                  {postalCodeVisible && <FormField label={shipping.country === "US" ? "ZIP code" : "Postal code"} htmlFor="shipping-postcode" hint={addressRegions.length ? undefined : "Optional"} required={addressRegions.length > 0} error={shippingValidationAttempted ? shippingFieldErrors.postcode : ""}>
                    <Input id="shipping-postcode" name="shipping-postcode" autoComplete="shipping postal-code" value={shipping.postcode} onChange={updateShipping("postcode")} required={addressRegions.length > 0} error={shippingValidationAttempted && Boolean(shippingFieldErrors.postcode)} />
                  </FormField>}
                  {deliveryAddressReviewEnabled && <>
                    <div className="sm:col-span-2">
                      <FormField label="Nearby landmark" htmlFor="shipping-landmark" hint="Optional">
                        <Input id="shipping-landmark" name="shipping-landmark" value={landmark} onChange={updateShipping("landmark")} maxLength={150} />
                      </FormField>
                    </div>
                    <div className="sm:col-span-2">
                      <FormField label="Delivery instructions" htmlFor="shipping-delivery-instructions" hint="Optional">
                        <Textarea id="shipping-delivery-instructions" name="shipping-delivery-instructions" rows={2} value={deliveryInstructions} onChange={updateShipping("deliveryInstructions")} maxLength={500} />
                      </FormField>
                    </div>
                  </>}
                </>}
                <FormField label="Phone" htmlFor="shipping-phone" hint={deliveryAddressReviewEnabled ? "Required for delivery" : "Optional"} required={deliveryAddressReviewEnabled} error={deliveryValidationAttempted ? shippingFieldErrors.phone : ""}>
                  <Input id="shipping-phone" name="shipping-phone" type="tel" autoComplete="shipping tel" value={shipping.phone} onChange={updateShipping("phone")} maxLength={deliveryAddressReviewEnabled ? 40 : undefined} required={deliveryAddressReviewEnabled} />
                </FormField>
                <div className="sm:col-span-2">
                  <FormField label={needsShipping ? "Country" : "Billing country"} htmlFor="shipping-country" required>
                    <Select id="shipping-country" name="shipping-country" autoComplete="shipping country" value={shipping.country} onChange={updateShipping("country")} required>
                      {hasReadyMadeDesigns ? UNIFORM_SHIPPING_COUNTRIES.map((zone) => <optgroup key={zone.label} label={zone.label}>{zone.countries.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</optgroup>) : <><option value="US">United States</option><option value="DM">Dominica</option></>}
                    </Select>
                  </FormField>
                </div>
                <div className="sm:col-span-2">
                  <FormField label="Email" htmlFor="checkout-email" required error={shippingValidationAttempted ? shippingFieldErrors.email : ""}>
                    <Input
                      id="checkout-email"
                      name="checkout-email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@email.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      error={shippingValidationAttempted && Boolean(shippingFieldErrors.email)}
                    />
                  </FormField>
                </div>
              </div>
              <UsShippingStatus verification={addressVerification} />
              {hasReadyMadeDesigns && <>
                <label className="mt-4 flex cursor-pointer items-center gap-2 rounded-xl border border-background-200 bg-background-50 px-3 py-2.5 text-xs font-semibold text-foreground-800">
                  <input type="checkbox" checked={useDifferentOrderContact} onChange={(event) => setUseDifferentOrderContact(event.target.checked)} className="h-4 w-4 rounded border-background-300 text-primary-600 focus:ring-primary-500" />
                  Add Contact Details if Different From Order
                </label>
                {useDifferentOrderContact && <div className="mt-3 rounded-2xl border border-background-200 bg-white p-4">
                  <h3 className="text-sm font-semibold text-foreground-900">Order Contact <span className="text-accent-700">Required</span></h3>
                  <p className="mb-3 mt-1 text-xs text-foreground-500">We send the receipt, production proof and order updates here.</p>
                  <div className="space-y-3">
                    <Input name="order-contact-name" autoComplete="section-order-contact name" aria-label="Order contact name" placeholder="Contact Name *" value={orderContact.name} onChange={(event) => setOrderContact((current) => ({ ...current, name: event.target.value }))} required error={shippingValidationAttempted && orderContact.name.trim().length < 2} />
                    <Input name="order-contact-email" type="email" autoComplete="section-order-contact email" aria-label="Order contact email address" placeholder="Email Address *" value={orderContact.email} onChange={(event) => setOrderContact((current) => ({ ...current, email: event.target.value }))} required error={shippingValidationAttempted && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(orderContact.email.trim())} />
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Input name="order-contact-phone" type="tel" autoComplete="section-order-contact tel" aria-label="Order contact phone number" placeholder="Phone" value={orderContact.phone} onChange={(event) => setOrderContact((current) => ({ ...current, phone: event.target.value }))} />
                      <Input aria-label="Club or team name" placeholder="Club / Team" value={orderContact.club} onChange={(event) => setOrderContact((current) => ({ ...current, club: event.target.value }))} />
                    </div>
                    <Textarea rows={2} aria-label="Additional order notes" placeholder="Deadline, delivery destination or production notes…" value={orderContact.notes} onChange={(event) => setOrderContact((current) => ({ ...current, notes: event.target.value }))} />
                  </div>
                </div>}
              </>}
              {readyMadeShippingRate && !pickupSelected && <div role="note" className="mt-3 rounded-xl border border-primary-200 bg-primary-50 px-3 py-2.5 text-xs text-primary-900"><strong>{readyMadeShippingRate.zoneLabel}:</strong> ${readyMadeShippingRate.amount.toFixed(2)} shipping for {readyMadeShippingRate.rangeLabel || (readyMadeShippingUnits >= 50 ? "50+ units" : "under 50 units")}.</div>}
              </fieldset>}
            </div>

            {dominicaOptions.pickup && (
              <fieldset disabled={orderStarting} className="mb-5 rounded-xl border border-background-200 bg-background-50 p-4">
                <legend className="px-1 text-sm font-semibold text-foreground-950">Fulfillment</legend>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-foreground-900">
                  <input type="radio" name="checkout-fulfillment" checked={!pickupSelected} onChange={() => setPickupRequested(false)} className="h-4 w-4 accent-primary-600" />
                  Delivery
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-foreground-900">
                  <input type="radio" name="checkout-fulfillment" checked={pickupSelected} onChange={() => setPickupRequested(true)} className="h-4 w-4 accent-primary-600" />
                  Local pickup in Dominica
                </label>
                <p className="text-xs leading-relaxed text-foreground-600">We’ll arrange pickup after you reserve your order. A Dominica address is required.</p>
              </fieldset>
            )}
            {shipping.country === "DM" && !dominicaOptions.payInPerson && (
              <p role="status" className="mb-4 rounded-xl border border-accent-200 bg-accent-50 p-3 text-sm text-accent-900">
                This cart includes an item unavailable for Dominica checkout.
              </p>
            )}

            {deliveryAddressReviewEnabled && !pickupSelected && <DeliveryAddressReview
              address={deliveryAddress}
              complete={deliveryAddressComplete}
              confirmed={deliveryAddressConfirmed}
              onConfirm={confirmDeliveryAddress}
              disabled={orderStarting || accountRequired}
            />}

            {config?.stripeEnabled && !pickupSelected && (
              <Button variant="primary" size="lg" className="w-full" onClick={startEmbeddedCheckout} disabled={orderActionsDisabled || deliveryConfirmationRequired}>
                {startingEmbeddedCheckout ? "Preparing payment…" : "Continue to payment"}
              </Button>
            )}

            {config?.stripeEnabled && config?.paypalEnabled && !pickupSelected && (
              <div className="flex items-center gap-3 my-3 text-xs text-foreground-500 font-label">
                <span className="flex-1 h-px bg-background-200" />
                or
                <span className="flex-1 h-px bg-background-200" />
              </div>
            )}

            {config?.paypalEnabled && !pickupSelected && (
              <PaypalButton
                clientId={config.paypalClientId}
                disabled={orderActionsDisabled || !addressVerification.canShip || deliveryConfirmationRequired}
                createOrder={async () => {
                  if (orderStarting || !requireCheckoutShipping()) {
                    throw new Error(deliveryAddressReviewEnabled ? "Complete and confirm the delivery address first." : "Complete the shipping address first.");
                  }
                  setStartingPaypalCheckout(true);
                  try {
                    const result = await createCartPaypalOrder(items, checkoutEmail, checkoutShipping, checkoutOrderContext);
                    return {
                      orderId: result.orderId,
                      paypalOrderId: result.paypalOrderId,
                      accessToken: result.accessToken,
                    };
                  } finally {
                    setStartingPaypalCheckout(false);
                  }
                }}
                captureOrder={(id, accessToken) => captureCartPaypalOrder(id, accessToken)}
                onSuccess={(id, result) => {
                  showCheckoutReceipt(navigate, result, "paid", id);
                  clearCart();
                }}
                onError={(message) => setError(message)}
              />
            )}

            {canPayInPerson && (
              <section aria-labelledby="local-payment-heading" className="mt-4 rounded-xl border border-primary-200 bg-primary-50 p-4">
                <h2 id="local-payment-heading" className="text-sm font-semibold text-primary-950">Pay in person in Dominica</h2>
                <p className="mb-3 mt-1 text-xs leading-relaxed text-foreground-600">
                  {pickupSelected && "Local pickup is reserved using in-person payment. Choose delivery for online payment. "}
                  Your order stays on hold until payment is confirmed. We’ll email payment instructions after checkout.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  className="w-full whitespace-normal! border-primary-500 bg-primary-50 text-center text-primary-800 hover:bg-primary-100"
                  onClick={placeLocalDominicaOrder}
                  disabled={orderActionsDisabled}
                >
                  {placingLocalOrder ? "Reserving order…" : "Reserve order and pay in person"}
                </Button>
              </section>
            )}

            {canRequestQuote && !pickupSelected && <>
              <div className="my-4 flex items-center gap-3 text-xs text-foreground-500 font-label">
                <span className="h-px flex-1 bg-background-200" />or<span className="h-px flex-1 bg-background-200" />
              </div>
              <div className="rounded-xl border border-primary-200 bg-primary-50/50 p-4">
                <div className="mb-3 flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-lg text-primary-700"><i className="ri-file-list-3-line" aria-hidden="true" /></span>
                  <span><strong className="block text-sm text-primary-950">Need approval before paying?</strong><span className="mt-0.5 block text-xs leading-relaxed text-foreground-600">Submit the complete order details for a formal quote. Payment and production will not begin yet.</span></span>
                </div>
                <Button type="button" variant="secondary" size="lg" className="w-full" onClick={requestQuote} disabled={orderActionsDisabled || deliveryConfirmationRequired}>
                  {requestingQuote ? "Submitting Quote Request…" : "Request Quote"}
                </Button>
              </div>
            </>}

            {!config?.stripeEnabled && !config?.paypalEnabled && !pickupSelected && (
              <>
                <p className="text-xs text-foreground-500 font-label mb-3">
                  Card payment isn't set up yet on this site — continuing takes you to
                  WooCommerce's own secure payment page instead.
                </p>
                <Button
                  variant="primary"
                  size="lg"
                  className="w-full"
                  onClick={useWooCommerceFallback}
                  disabled={orderActionsDisabled || deliveryConfirmationRequired}
                >
                  {fallingBack ? "Redirecting…" : "Continue to payment"}
                </Button>
              </>
            )}
          </>
        ) : (
          <Elements stripe={getStripe(config.stripePublishableKey)} options={{ clientSecret: activeCardCheckout.clientSecret }}>
            <StripePaymentForm
              orderId={activeCardCheckout.orderId}
              accessToken={activeCardCheckout.accessToken}
              onSuccess={(result) => {
                showCheckoutReceipt(navigate, result, "paid", activeCardCheckout.orderId);
                clearCart();
              }}
            />
          </Elements>
        ))}
      </div>
    </div>
  );
}

function HostedPaymentReturn({ hosted }) {
  const awaitingResult = hosted.status === "checking" || hosted.status === "paid" || hosted.status === "closed";
  let message = "Checking the order with WooCommerce…";
  if (hosted.status === "payable") {
    message = "This order still needs payment. Resume the same order when you’re ready.";
  } else if (hosted.status === "pending") {
    message = "WooCommerce is still processing this order. Check the status again before retrying payment.";
  } else if (hosted.status === "unavailable") {
    message = "We couldn’t verify payment. Check this order’s status before paying again.";
  }

  return (
    <div className="mx-auto min-h-[60vh] max-w-2xl px-4 pb-20 pt-28 md:px-8">
      <h1 className="mb-5 font-heading text-3xl font-light text-foreground-950">Checkout</h1>
      <section aria-labelledby="hosted-payment-heading" className="rounded-xl border border-background-200 bg-background-50 p-5">
        <h2 id="hosted-payment-heading" className="text-base font-semibold text-foreground-950">Payment for order #{hosted.attempt.orderId}</h2>
        <p role="status" className="mt-2 text-sm text-foreground-700">{message}</p>
        {!awaitingResult && (
          <div className="mt-4 flex flex-wrap gap-2">
            {hosted.status === "payable" && hosted.checkoutUrl && (
              <Button href={hosted.checkoutUrl} onClick={hosted.rememberResume} className="min-h-11">Resume payment</Button>
            )}
            <Button variant="outline" onClick={hosted.checkStatus} className="min-h-11">Check payment status</Button>
            {hosted.status === "unavailable" && hosted.dismiss && (
              <Button variant="ghost" onClick={hosted.dismiss} className="min-h-11">Back to checkout</Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function CheckoutLineItem({ label, quantity, unitPrice, total }) {
  return <div className="flex items-start justify-between gap-4 py-1.5 text-sm">
    <span className="min-w-0 text-foreground-700">
      <span className="block">{label} × {quantity}</span>
      <span className="block text-[11px] text-foreground-500">{formatUsd(unitPrice)} per unit</span>
    </span>
    <span className="shrink-0 font-semibold text-foreground-950">{formatUsd(total)}</span>
  </div>;
}

function StripePaymentForm({ orderId, accessToken, onSuccess }) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    setSubmitting(true);
    setError(null);

    const { error: stripeError } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
    });

    if (stripeError) {
      setError(stripeError.message || "Payment failed. Please try again.");
      setSubmitting(false);
      return;
    }

    // Never trust the client's own belief that payment succeeded —
    // confirmOrder() asks Stripe directly, server-side, before marking
    // the WooCommerce order paid.
    try {
      const result = await confirmOrder(orderId, accessToken);
      if (result.status === "paid") {
        onSuccess(result);
      } else {
        setError("Payment is still processing — check your email for confirmation shortly.");
        setSubmitting(false);
      }
    } catch {
      setError("Payment went through, but we couldn't confirm it immediately. Check your email.");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <PaymentElement />
      {error && (
        <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-accent-50 border border-accent-200 text-sm text-accent-700">
          {error}
        </div>
      )}
      <Button
        type="submit"
        variant="primary"
        size="lg"
        className="w-full mt-5"
        disabled={!stripe || submitting}
      >
        {submitting ? "Processing…" : "Pay now"}
      </Button>
    </form>
  );
}
