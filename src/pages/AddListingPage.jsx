import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import {
  findIndustry,
  resolveListingIndustrySlug,
} from "../data/industries";
import { EDUCATION_CHOICES } from "../data/profileChoices";
import {
  submitListing,
  updateListing,
  getListingBySlug,
  getMyListings,
  getBookingSettings,
  saveBookingSettings,
  getListingMedia,
  saveListingMedia,
  resumeSavedListingDraft,
  getCheckoutConfig,
  createListingPaymentIntent,
  confirmListingPayment,
  createListingPaypalOrder,
  captureListingPaypalOrder,
  setListingTier,
} from "../data/repository";
import { getStripe } from "../lib/stripeClient";
import Button from "../components/ui/Button";
import ListingIndustryPicker from "../components/ListingIndustryPicker";
import { listingQuickEditPath } from "../components/ListingQuickEditLinks";
import ListingSearchPicker from "../components/ListingSearchPicker";
import { listingCountryOptions } from "../data/listingCountries";
import ListingTierCards from "../components/ListingTierCards";
import DemoModeNotice from "../components/DemoModeNotice";
import ListingProfile from "../components/ListingProfile";
import PaypalButton from "../components/PaypalButton";
import { FormField, Input, Select, Textarea } from "../components/ui/FormField";
import PositionPicker from "../components/ui/PositionPicker";
import { ListingCoverBackdrop } from "../components/ui/ListingCardCover";
import PayoutSettingsFields from "../components/PayoutSettingsFields";
import BookingRateEditor from "../components/booking/BookingRateEditor";
import {
  hasCompletePayoutDetails,
  hasPaidBookingRate,
  missingPayoutFieldIds,
} from "../lib/payoutSettings";
import { Spinner, ErrorState } from "../components/ui/States";
import { isLiveApi } from "../lib/config";
import { notifyListingPublished } from "../lib/requestCache";
import { hasUploads, prepareGallery, preparedGallery } from "../lib/listingPhotos";
import { trackMarketingEventOnce } from "../lib/marketingAnalytics";
import { getStoredUser } from "../lib/apiClient";
import { useDraftEditorLock, useListingDraftSync } from "../hooks/useListingDraftSync";
import ListingDraftStatus from "../components/ListingDraftStatus";
import {
  createListingDraftId,
  getListingAccountRecovery,
  getListingEditRecovery,
  getListingDraft,
  getListingDrafts,
  isListingDraftId,
  removeListingAccountRecovery,
  removeListingEditRecovery,
  removeListingDraft,
  restoreListingDraftForm,
  saveListingAccountRecovery,
  saveListingEditRecovery,
} from "../lib/listingDrafts";
import { useAuth } from "../hooks/useAuth";
import { listingDescriptionError } from "../lib/listingDescription";
import { DIRECTORY_COVER_FRAME, DIRECTORY_COVER_RATIO, imageCropStyle, normalizeImageFit, resolveSmartImageFit } from "../lib/imagePosition";
import { decodeEntities } from "../lib/mappers";
import {
  LISTING_SOCIAL_LINK_PREFIXES,
  listingSocialInputValue,
  normalizeListingSocialLink,
} from "../lib/listingSocialLinks";
import {
  coverPhotoDimensionError,
  coverPhotoFileError,
  readImageDimensions,
} from "../lib/imageUpload";
import {
  bookingRateUnit,
  bookingRateLabel,
  bookingTypeOptions,
  isFreeMeetingPricing,
  isRentalBookingType,
  MAX_MEETING_DURATION_MINUTES,
  normalizeBookingPriceUnit,
  normalizeRentalRateUnit,
  normalizeBookingType,
  rentalRateUnitOptions,
} from "../lib/bookingTypes";
import {
  completeListingOnboarding,
  getListingOnboardingDraft,
} from "../lib/listingOnboarding";

const GUEST_DRAFT_OWNER = "guest";
const DESCRIPTION_LABEL = "Description of Goods or Services offered";
const COVER_PHOTO_GUIDANCE = "Recommended for directory cards: 1600 × 1200 px (4:3). Max 2 MB.";

const steps = [
  { n: 1, label: "Plan" },
  { n: 2, label: "Listing Details" },
  { n: 3, label: "Contact & Photos" },
  { n: 4, label: "Preview & Submit" },
];

function listingDraftProgress(form, step, coverError, meetingError) {
  const complete = [
    form.tier === "free" || form.tier === "classified",
    missingBusinessRequiredFieldIds(form).length === 0,
    hasValidEmail(form.email) && !coverError && !meetingError && hasCompletePayoutDetails(form)
      && socialPlatforms.every((platform) => normalizeListingSocialLink(platform, form[platform]) !== null),
    false,
  ];
  const completed = Math.min(step, complete.indexOf(false));
  return {
    step: Math.min(step, completed + 1),
    completed,
    total: steps.length,
    remaining: steps.slice(completed).map(({ label }) => label),
  };
}

const priceChoices = ["$", "$$", "$$$"];
const stepWidths = {
  1: "max-w-4xl",
  2: "max-w-3xl",
  3: "max-w-[52rem]",
  4: "max-w-[46rem] has-[>details[open]]:max-w-[84rem]",
};
const socialPlatformLabels = {
  instagram: "Instagram",
  facebook: "Facebook",
  youtube: "YouTube",
  twitter: "X / Twitter",
};
const socialPlatforms = Object.keys(socialPlatformLabels);
const socialInputValues = (contact) => Object.fromEntries(
  socialPlatforms.map((platform) => [platform, listingSocialInputValue(platform, contact?.[platform])]),
);

function applySavedBookingSettings(form, settings, contact) {
  return {
    ...form,
    bookingEnabled: Boolean(settings.bookingEnabled),
    hideContactInfo: Boolean(settings.hideContactInfo),
    phone: settings.phone ?? form.phone,
    email: settings.email ?? form.email,
    website: settings.website ?? form.website,
    ...socialInputValues(contact),
    whatsapp: settings.whatsapp ?? form.whatsapp,
    bookingType: normalizeBookingType(settings.bookingType),
    bookingPrice: ((settings.bookingPriceCents || 0) / 100).toFixed(2),
    bookingRentalRateUnit: normalizeRentalRateUnit(settings.bookingRentalRateUnit, settings.bookingType),
    bookingRateRules: settings.bookingRateRules || [],
    bookingDurationMinutes: String(settings.bookingDurationMinutes || 30),
    bookingPriceUnit: settings.bookingPriceUnit || "appointment",
    bookingMaxDurationMinutes: String(settings.bookingMaxDurationMinutes || 120),
    bookingMeetingUrl: settings.bookingMeetingUrl || "",
    bookingMeetingInstructions: settings.bookingMeetingInstructions || "",
    bookingMeetingDetails: [settings.bookingMeetingUrl, settings.bookingMeetingInstructions].filter(Boolean).join("\n\n"),
    bookingPayoutMethod: settings.bookingPayoutMethod || "",
    bookingPayoutAccountName: settings.bookingPayoutAccountName || "",
    bookingPayoutBankName: settings.bookingPayoutBankName || "",
    bookingPayoutBankCountry: settings.bookingPayoutBankCountry || "Dominica",
    bookingPayoutAccountNumber: settings.bookingPayoutAccountNumber || "",
    bookingPayoutRoutingNumber: settings.bookingPayoutRoutingNumber || "",
    bookingPayoutSwiftCode: settings.bookingPayoutSwiftCode || "",
    bookingPayoutDigitalProvider: settings.bookingPayoutDigitalProvider || "",
    bookingPayoutDigitalAccount: settings.bookingPayoutDigitalAccount || "",
  };
}
const hasValidRequiredYears = (value) => /^\d+$/.test(String(value)) && Number(value) <= 80;
const requiresDegreeType = (form) => Boolean(String(form.education ?? "").trim());
const isDegreeTypeMissing = (form) => requiresDegreeType(form) && !String(form.degreeType ?? "").trim();

export function listingLocationParts(value) {
  const parts = String(value || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;

  const city = parts[0];
  const country = parts[parts.length - 1];
  const region = parts.slice(1, -1).join(", ");
  const validPart = (part) => part.length >= 2 && /[\p{L}]/u.test(part);
  return validPart(city) && (!region || validPart(region)) && validPart(country)
    ? { city, region, country }
    : null;
}

export const hasCompleteListingLocation = (value) => Boolean(listingLocationParts(value));

export function listingLocationFields(value) {
  const parts = String(value || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return { area: parts[0] || "", country: "" };
  return {
    area: parts.slice(0, -1).join(", "),
    country: parts[parts.length - 1],
  };
}

export function listingLocationValue(area, country) {
  return [String(area || "").trim(), String(country || "").trim()].filter(Boolean).join(", ");
}

function normalizeListingLocationFields(form) {
  const fields = listingLocationFormFields(form);
  const area = String(fields.area || "").trim();
  const country = String(fields.country || "").trim();
  return {
    ...form,
    locationArea: area,
    locationCountry: country,
    location: listingLocationValue(area, country),
  };
}

function listingLocationFormFields(form) {
  const saved = listingLocationFields(form.location);
  return {
    area: Object.prototype.hasOwnProperty.call(form, "locationArea") ? form.locationArea : saved.area,
    country: Object.prototype.hasOwnProperty.call(form, "locationCountry") ? form.locationCountry : saved.country,
  };
}

export function missingBusinessRequiredFieldIds(form, requireTwoSentences = true) {
  const locationFields = listingLocationFormFields(form);
  return [
    !String(form.businessName || "").trim() && "businessName",
    !findIndustry(form.category) && "category",
    !form.priceTier && "priceTier",
    isDegreeTypeMissing(form) && "degreeType",
    !hasValidRequiredYears(form.yearsExperience) && "yearsExperience",
    listingDescriptionError(form.description, requireTwoSentences) && "description",
    !String(locationFields.area || "").trim() && "locationArea",
    !String(locationFields.country || "").trim() && "locationCountry",
  ].filter(Boolean);
}
const hasValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim());

export function prefillListingFromAccount(form, account) {
  return {
    ...form,
    businessName: form.businessName?.trim() ? form.businessName : String(account.name || "").trim(),
    email: form.email?.trim() ? form.email : String(account.email || "").trim(),
  };
}

export function listingSubmissionConfirmation({ isEditing, tier, listingStatus, paymentStatus, publicationPending }) {
  if (publicationPending && listingStatus !== "publish") return {
    title: paymentStatus === "paid" ? "Payment received" : "Listing received",
    message: "Your listing is saved. We’ll retry publication automatically. You can check your dashboard without submitting again.",
  };
  if (paymentStatus === "paid") {
    if (listingStatus === "publish") {
      return { title: isEditing ? "Listing upgraded" : "Listing published", message: "Payment received. Your Classified listing is live in the directory." };
    }
    return {
      title: "Payment received",
      message: listingStatus === "pending"
        ? "Your Classified listing is awaiting review."
        : "Check your dashboard for your listing’s publication status.",
    };
  }
  if (isEditing) return {
    title: "Changes saved",
    message: tier === "classified" && listingStatus === "publish" && paymentStatus === "unpaid"
      ? "Your Free listing stays live until payment is confirmed."
      : "",
  };
  if (listingStatus === "publish") {
    return { title: "Listing published", message: "Your listing is live in the directory." };
  }
  if (tier === "classified") {
    return {
      title: "Listing saved",
      message: listingStatus === "draft"
        ? "Your Classified listing will stay private until payment is verified."
        : "Payment is still required for the Classified plan.",
    };
  }
  if (listingStatus === "draft") {
    return { title: "Listing saved as draft", message: "Resume your listing from your dashboard." };
  }
  return {
    title: "Listing submitted",
    message: listingStatus === "pending"
      ? "Your listing is awaiting review."
      : "Check your dashboard for your listing’s publication status.",
  };
}

export function savedSellProductsSelection(publicListing, ownedListings = []) {
  const ownedListing = ownedListings.find(
    (listing) =>
      Number(listing.id) === Number(publicListing?.id) || listing.slug === publicListing?.slug
  );
  return typeof ownedListing?.sellProducts === "boolean"
    ? ownedListing.sellProducts
    : Boolean(publicListing?.sellProducts);
}

export function savedBookingSelection(publicListing, ownedListings = []) {
  const ownedListing = ownedListings.find(
    (listing) =>
      Number(listing.id) === Number(publicListing?.id) || listing.slug === publicListing?.slug
  );
  return typeof ownedListing?.bookingEnabled === "boolean"
    ? ownedListing.bookingEnabled
    : Boolean(publicListing?.bookingEnabled);
}

export function savedIndustrySelection(publicListing, ownedListings = []) {
  const ownedListing = ownedListings.find(
    (listing) =>
      Number(listing.id) === Number(publicListing?.id) || listing.slug === publicListing?.slug
  );
  return resolveListingIndustrySlug(ownedListing) || resolveListingIndustrySlug(publicListing);
}

const initialForm = {
  tier: "",
  businessName: "",
  category: "",
  priceTier: "",
  description: "",
  tags: "",
  location: "",
  locationArea: "",
  locationCountry: "",
  education: "",
  degreeType: "",
  experienceLevel: "",
  yearsExperience: "",
  phone: "",
  email: "",
  website: "",
  instagram: "",
  facebook: "",
  youtube: "",
  twitter: "",
  whatsapp: "",
  logoFile: null,
  logoPreview: "",
  logoPosition: "center",
  logoZoom: 1,
  photoFile: null,
  photoPreview: "",
  coverPosition: "center",
  coverZoom: 1,
  coverFit: "smart",
  galleryFiles: [],
  galleryPreviews: [],
  sellProducts: false,
  bookingEnabled: false,
  hideContactInfo: false,
  bookingType: "appointment",
  bookingPrice: "0",
  bookingRentalRateUnit: "night",
  bookingRateRules: [],
  bookingDurationMinutes: "30",
  bookingPriceUnit: "appointment",
  bookingMaxDurationMinutes: "120",
  bookingMeetingUrl: "",
  bookingMeetingInstructions: "",
  bookingMeetingDetails: "",
  bookingPayoutMethod: "",
  bookingPayoutAccountName: "",
  bookingPayoutBankName: "",
  bookingPayoutBankCountry: "Dominica",
  bookingPayoutAccountNumber: "",
  bookingPayoutRoutingNumber: "",
  bookingPayoutSwiftCode: "",
  bookingPayoutDigitalProvider: "",
  bookingPayoutDigitalAccount: "",
  amenities: "",
};

const demoForm = {
  ...initialForm,
  tier: "classified",
  businessName: "James Local Fruits",
  category: "catering",
  priceTier: "$",
  description: "We grow fresh produce for families and restaurants in Roseau. Our market stall offers seasonal fruit and vegetables.",
  tags: "farm-to-table, organic, local produce",
  amenities: "Delivery, Pickup",
  location: "Roseau, Saint George Parish, Dominica",
  locationArea: "Roseau, Saint George Parish",
  locationCountry: "Dominica",
  education: "Professional Certificate",
  degreeType: "Food Safety & Hospitality",
  yearsExperience: "25",
  phone: "+1 (767) 555-0148",
  email: "hello@jameslocalfruits.dm",
  website: "jameslocalfruits.dm",
  instagram: "jameslocalfruits",
  photoPreview: "/uploads/hero.webp",
};

const meetingMaximumPresets = [
  [30, "30 minutes"],
  [60, "1 hour"],
  [90, "1 hour 30 minutes"],
  [120, "2 hours"],
  [180, "3 hours"],
  [240, "4 hours"],
  [300, "5 hours"],
  [360, "6 hours"],
  [480, "8 hours"],
];

function isValidMeetingMaximum(value, minimum) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= minimum && minutes <= MAX_MEETING_DURATION_MINUTES;
}

/**
 * Maps the wizard's in-progress form state into the exact same data shape
 * ListingDetailPage.jsx builds for a real, saved listing — so
 * <ListingProfile> renders identically for both. New listings obviously
 * have no reviews/verification/rating yet, so those are zeroed out rather
 * than faked.
 */
function buildPreviewData(form) {
  const industry = findIndustry(form.category);
  const freeMeeting = isFreeMeetingPricing(form.bookingType, form.bookingPriceUnit);
  const contactHidden = form.bookingEnabled && hasPaidBookingRate(form);
  const hasContactInfo = Boolean(
    form.phone ||
      form.email ||
      form.website ||
      form.instagram ||
      form.facebook ||
      form.youtube ||
      form.twitter ||
      form.whatsapp
  );

  return {
    title: form.businessName || "Your business name",
    category: industry
      ? `${industry.label}${form.priceTier ? ` · ${form.priceTier}` : ""}`
      : "Industry",
    categoryPath: industry?.categorySlug || "",
    parentCategorySlug: industry?.categorySlug || "",
    categoryLabel: industry?.categoryLabel || "",
    parentCategoryLabel: industry?.categoryLabel || "",
    industrySlug: industry?.slug || "",
    industryLabel: industry?.label || "",
    badge: form.tier === "classified" ? "Classified" : "Free",
    verified: false,
    rating: "0",
    reviewCount: "0",
    location: form.location || "Location not set",
    price: form.priceTier || "",
    education: form.education || "",
    degreeType: form.degreeType || "",
    experienceLevel: form.experienceLevel || "",
    yearsExperience: form.yearsExperience || "",
    description:
      form.description || "No description added yet — this is where your story goes.",
    tags: form.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
    amenities: form.amenities
      ? form.amenities.split(",").map((a) => a.trim()).filter(Boolean)
      : [],
    hours: [],
    gallery: form.photoPreview
      ? [
          { alt: form.businessName || "Cover photo", src: form.photoPreview },
          ...form.galleryPreviews.map((src, i) => ({
            alt: `${form.businessName || "Gallery"} ${i + 1}`,
            src,
          })),
        ]
      : form.galleryPreviews.map((src, i) => ({
          alt: `${form.businessName || "Gallery"} ${i + 1}`,
          src,
        })),
    reviews: [],
    contactHidden,
    contact: hasContactInfo
      ? {
          phone: contactHidden ? "" : form.phone || "",
          email: "",
          website: contactHidden ? "" : form.website || "",
          websiteUrl: contactHidden
            ? ""
            : form.website
              ? form.website.startsWith("http")
                ? form.website
                : `https://${form.website}`
              : "",
          address: contactHidden ? "" : form.location || "",
          instagram: contactHidden ? "" : form.instagram || "",
          facebook: contactHidden ? "" : form.facebook || "",
          youtube: contactHidden ? "" : form.youtube || "",
          twitter: contactHidden ? "" : form.twitter || "",
          whatsapp: contactHidden ? "" : form.whatsapp || "",
        }
      : null,
    mapEmbedUrl: null,
    logo: form.logoPreview || "",
    logoPosition: form.logoPosition || "center",
    logoZoom: form.logoZoom || 1,
    coverPosition: form.coverPosition || "center",
    coverZoom: form.coverZoom || 1,
    coverFit: !form.photoPreview && form.coverFit === "cover" ? "contain" : form.coverFit || "smart",
    bookingEnabled: form.bookingEnabled,
    bookingType: form.bookingType,
    bookingPriceCents: freeMeeting ? 0 : Math.max(0, Math.round((Number(form.bookingPrice) || 0) * 100)),
    bookingRentalRateUnit: isRentalBookingType(form.bookingType)
      ? normalizeRentalRateUnit(form.bookingRentalRateUnit, form.bookingType)
      : "",
    bookingRateRules: freeMeeting ? [] : form.bookingRateRules,
    bookingDurationMinutes: Number(form.bookingDurationMinutes) || 30,
    bookingPriceUnit: normalizeBookingPriceUnit(form.bookingPriceUnit, form.bookingType),
    bookingMaxDurationMinutes: Number(form.bookingMaxDurationMinutes) || 120,
  };
}

function StepIndicator({ current }) {
  const currentStep = steps.find((step) => step.n === current) || steps[0];

  return (
    <nav aria-label="Listing registration progress" className="mt-3 sm:mt-4">
      <div className="rounded-xl border border-background-200/80 bg-background-50/90 p-3 shadow-sm lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-primary-700">
            Step {current} of {steps.length}
          </span>
          <span className="truncate text-xs font-semibold text-foreground-900">
            {currentStep.label}
          </span>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5" aria-hidden="true">
          {steps.map((step) => (
            <span
              key={step.n}
              className={`h-1.5 rounded-full ${step.n <= current ? "bg-primary-700" : "bg-background-300"}`}
            />
          ))}
        </div>
      </div>
      <ol className="hidden w-full items-center rounded-2xl border border-background-200/80 bg-background-50/80 p-2 shadow-sm lg:flex">
        {steps.map((step, i) => {
          const isCurrent = step.n === current;
          const isComplete = step.n < current;
          return (
            <Fragment key={step.n}>
              <li className="shrink-0">
                <div
                  aria-current={isCurrent ? "step" : undefined}
                  className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                    isCurrent
                      ? "bg-primary-700 text-white shadow-sm"
                      : isComplete
                        ? "bg-primary-50 text-primary-800"
                        : "text-foreground-500"
                  }`}
                >
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] ${
                      isCurrent
                        ? "bg-white/20 text-white"
                        : isComplete
                          ? "bg-primary-200 text-primary-900"
                          : "bg-background-200 text-foreground-600"
                    }`}
                  >
                    {isComplete ? (
                      <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2">
                        <path d="m3 8 3 3 7-7" />
                      </svg>
                    ) : step.n}
                  </span>
                  <span>{step.label}</span>
                </div>
              </li>
              {i < steps.length - 1 && (
                <li aria-hidden="true" role="presentation" className="mx-2 flex min-w-9 flex-1 items-center">
                  <svg
                    viewBox="0 0 36 12"
                    preserveAspectRatio="none"
                    className={`h-3 w-full ${isComplete ? "text-primary-400" : "text-background-400"}`}
                  >
                    <path d="M1 6h30M26 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </li>
              )}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}

function OwnerAccountPanel({ account, onChange, signInHref, showRequiredErrors = false, resumingDraft = false }) {
  const termsAreMissing = showRequiredErrors && !account.agree;
  const nameIsMissing = showRequiredErrors && !account.name.trim();
  const emailIsInvalid = showRequiredErrors && !hasValidEmail(account.email);
  const passwordIsInvalid = showRequiredErrors && account.password.length < 8;
  const confirmationIsInvalid = showRequiredErrors && (!account.confirmPassword || account.password !== account.confirmPassword);

  return (
    <section className="mt-5 rounded-2xl border border-primary-200 bg-gradient-to-br from-primary-50 to-background-50 p-4 shadow-[0_14px_38px_rgba(23,84,55,0.08)] sm:mt-8 sm:p-5 md:p-6">
      <div className="mb-4 flex items-start gap-3 sm:mb-5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-700 text-background-50 sm:h-10 sm:w-10">
          <i className="ri-user-add-line text-lg" />
        </span>
        <div>
          <h2 className="font-heading text-lg font-semibold text-primary-950 sm:text-xl">Your Listing Account Details</h2>
          <p className="mt-1 text-xs leading-relaxed text-foreground-600">
            {resumingDraft
              ? "Re-enter your password to continue your saved listing."
              : "We’ll create your business listing account when you submit your completed listing."}
          </p>
        </div>
      </div>
      {/* Native autofill can skip change events. Keep those values through rerenders until Continue reads the controls. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
        <FormField label="Account name" htmlFor="accountName" required error={nameIsMissing ? "Enter an account name." : ""}>
          <Input id="accountName" name="accountName" autoComplete="section-account name" placeholder="Personal or business name" defaultValue={account.name} onChange={onChange("name")} error={nameIsMissing} aria-invalid={nameIsMissing || undefined} required />
        </FormField>
        <FormField label="Account email" htmlFor="accountEmail" required error={emailIsInvalid ? "Enter a valid email address." : ""}>
          <Input id="accountEmail" name="accountEmail" type="email" autoComplete="section-account email" placeholder="owner@email.com" defaultValue={account.email} onChange={onChange("email")} error={emailIsInvalid} aria-invalid={emailIsInvalid || undefined} required />
        </FormField>
        <FormField label="Password" htmlFor="accountPassword" hint="At least 8 characters" required error={passwordIsInvalid ? "Use at least 8 characters." : ""}>
          <Input id="accountPassword" name="accountPassword" type="password" autoComplete="section-account new-password" placeholder="••••••••" minLength={8} defaultValue={account.password} onChange={onChange("password")} error={passwordIsInvalid} aria-invalid={passwordIsInvalid || undefined} required />
        </FormField>
        <FormField label="Confirm password" htmlFor="accountConfirmPassword" required error={confirmationIsInvalid ? "Passwords must match." : ""}>
          <Input id="accountConfirmPassword" name="accountConfirmPassword" type="password" autoComplete="section-account new-password" placeholder="••••••••" minLength={8} defaultValue={account.confirmPassword} onChange={onChange("confirmPassword")} error={confirmationIsInvalid} aria-invalid={confirmationIsInvalid || undefined} required />
        </FormField>
      </div>
      <label className={`mt-4 flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs transition-all ${termsAreMissing ? "border-2 border-red-500 bg-red-50 text-red-900 ring-4 ring-red-200 shadow-[0_0_0_6px_rgba(254,202,202,0.45),0_10px_24px_rgba(220,38,38,0.12)]" : "border-transparent text-foreground-700"}`}>
        <input id="accountTerms" type="checkbox" className={`mt-0.5 rounded ${termsAreMissing ? "border-red-500 accent-red-600" : "border-background-300"}`} checked={account.agree} onChange={onChange("agree")} aria-invalid={termsAreMissing || undefined} aria-describedby={termsAreMissing ? "accountTermsError" : undefined} />
        <span>
          I agree to the <Link to="/terms" target="_blank" className="font-semibold text-primary-800">Terms</Link> and <Link to="/privacy" target="_blank" className="font-semibold text-primary-800">Privacy Policy</Link>.
          {termsAreMissing && <span id="accountTermsError" className="ml-1 font-semibold text-red-700">Required to continue.</span>}
        </span>
      </label>
      <p className="mt-5 border-t border-primary-200/80 pt-4 text-center text-sm text-foreground-600">
        Already have an account?{" "}
        <Link to={signInHref} className="font-semibold text-primary-800 transition hover:text-primary-950 hover:underline">
          Sign in
        </Link>
      </p>
    </section>
  );
}

/**
 * Mobile in-app browsers (notably Instagram and Messenger on iOS) can paint
 * autofilled values without dispatching the input/change events React needs
 * to update controlled state. Read the visible controls before validating so
 * the value the owner sees is the value the wizard submits.
 */
export function accountFromVisibleControls(account, scope = globalThis.document) {
  if (!scope?.getElementById) return account;
  const nameControl = scope.getElementById("accountName");
  const emailControl = scope.getElementById("accountEmail");
  const passwordControl = scope.getElementById("accountPassword");
  const confirmationControl = scope.getElementById("accountConfirmPassword");
  const checkbox = scope.getElementById("accountTerms");
  if (!nameControl && !emailControl && !passwordControl && !confirmationControl && !checkbox) return account;
  const value = (id, fallback) => scope.getElementById(id)?.value ?? fallback;
  return {
    ...account,
    name: value("accountName", account.name),
    email: value("accountEmail", account.email),
    password: value("accountPassword", account.password),
    confirmPassword: value("accountConfirmPassword", account.confirmPassword),
    agree: checkbox ? checkbox.checked : account.agree,
  };
}

function SocialHandleInput({ prefix, value, ...props }) {
  const text = value ?? "";
  const showPrefix = !/[:/]/.test(text);
  const visiblePrefix = text.startsWith("@") ? prefix.replace(/@$/, "") : prefix;
  return (
    <div className={`flex min-w-0 items-center rounded-lg border bg-background-50 transition-colors focus-within:border-primary-400 ${props["aria-invalid"] ? "border-red-500 ring-4 ring-red-100" : "border-background-300"}`}>
      {showPrefix && <span aria-hidden="true" className="shrink-0 pl-3.5 text-sm text-foreground-500 sm:pl-4">{visiblePrefix}</span>}
      <Input
        {...props}
        value={text}
        placeholder="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={`!border-0 !bg-transparent !shadow-none !ring-0 ${showPrefix ? "!pl-1" : ""}`}
      />
    </div>
  );
}

function QuickPhotoPreview({ src, alt, shape, position, zoom, fit }) {
  const [naturalRatio, setNaturalRatio] = useState(null);
  const cover = shape === "cover";
  const displayFit = cover ? resolveSmartImageFit(fit, naturalRatio, DIRECTORY_COVER_RATIO) : "cover";
  return (
    <div className={`relative overflow-hidden border border-background-200 bg-background-100 ${cover ? `w-full rounded-xl ${DIRECTORY_COVER_FRAME}` : "mx-auto size-28 rounded-full"}`}>
      {displayFit === "contain" && <ListingCoverBackdrop src={src} />}
      <img
        src={src}
        alt={alt}
        onLoad={({ currentTarget }) => setNaturalRatio(currentTarget.naturalWidth / currentTarget.naturalHeight)}
        className={`absolute inset-0 size-full ${cover ? "listing-cover-media" : ""} ${displayFit === "contain" ? "object-contain" : "object-cover"}`}
        style={imageCropStyle(position, zoom, displayFit)}
      />
    </div>
  );
}

export default function AddListingPage() {
  const { slug: editSlug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const auth = useAuth();
  const requestedSection = searchParams.get("quickEdit");
  const quickEdit = editSlug && (requestedSection === "photos" || requestedSection === "bookings") ? requestedSection : "";
  const registration = useRef(null);
  const owner = auth.isAuthenticated ? getStoredUser()?.id : null;
  const completingRegistration = registration.current && auth.email?.toLowerCase() === registration.current;
  const ownerKey = completingRegistration ? GUEST_DRAFT_OWNER : owner || GUEST_DRAFT_OWNER;
  // Never let a transient missing user record turn an account editor into
  // a guest editor. Only a completed guest registration may keep its UI.
  if (auth.isAuthenticated && !owner && isLiveApi) {
    return <Spinner className="pt-16 md:pt-20 min-h-[60vh]" />;
  }
  return <ListingSession key={ownerKey} {...{ editSlug, searchParams, setSearchParams, auth, quickEdit, registration }} />;
}

function ListingSession(props) {
  const { editSlug, quickEdit, searchParams } = props;
  const [entryDraftId] = useState(createListingDraftId);
  const editorKey = JSON.stringify([editSlug, quickEdit, searchParams.get("savedDraft"), searchParams.get("draft") || entryDraftId]);
  return <ListingEditor key={editorKey} {...props} entryDraftId={entryDraftId} />;
}

function ListingEditor({ editSlug, searchParams, setSearchParams, auth, quickEdit, registration, entryDraftId }) {
  const navigate = useNavigate();
  const { key: navigationKey } = useLocation();
  const quickPhotos = quickEdit === "photos";
  const quickBookings = quickEdit === "bookings";
  const quickSource = searchParams.get("from");
  const quickFromSeller = quickSource === "seller";
  const quickFromBookings = quickBookings && quickSource === "bookings";
  const listingPath = `/listings/${encodeURIComponent(editSlug || "")}`;
  const quickReturnTo = quickFromBookings ? "/my-bookings" : quickFromSeller ? "/dashboard#my-listings" : listingPath;
  const quickReturnLabel = quickFromBookings ? "Back to My Bookings" : quickFromSeller ? "Back to Seller Center" : "Back to listing";
  const quickTitle = quickPhotos ? "Edit photos" : "Booking settings";
  const quickSignInHref = `/auth/login?redirect=${encodeURIComponent(listingQuickEditPath(editSlug, quickEdit, quickFromBookings ? "bookings" : quickFromSeller ? "seller" : ""))}`;
  const requestedDraft = editSlug || searchParams.has("savedDraft") ? null : searchParams.get("draft");
  const localDraftId = isListingDraftId(requestedDraft) ? requestedDraft : "";
  const savedDraftId = !editSlug && /^\d+$/.test(searchParams.get("savedDraft") || "") ? searchParams.get("savedDraft") : "";
  const [resumedClientId, setResumedClientId] = useState("");
  const isEditing = Boolean(editSlug || (savedDraftId && !resumedClientId));
  const draftOwner = auth.isAuthenticated ? String(getStoredUser()?.id || auth.email) : GUEST_DRAFT_OWNER;
  const editRecoveryKey = editSlug ? `${draftOwner}:slug:${editSlug}` : savedDraftId ? `${draftOwner}:saved:${savedDraftId}` : "";
  const activeDraftId = resumedClientId || localDraftId || entryDraftId;
  const requestedTier = searchParams.get("tier");
  const submitQuery = searchParams.toString();
  const signInHref = `/auth/login?redirect=${encodeURIComponent(`/listings/submit${submitQuery ? `?${submitQuery}` : ""}`)}`;
  const isOnboarding = !isEditing && searchParams.get("onboarding") === "1";
  const isManagingPlan = !quickEdit && isEditing && searchParams.get("managePlan") === "1";
  const isManagingBookings = !quickEdit && isEditing && searchParams.get("manageBookings") === "1";
  const previewStep = !quickEdit && import.meta.env.DEV ? Number(searchParams.get("previewStep")) : 0;

  const [step, setStep] = useState(quickEdit ? 3 : previewStep >= 1 && previewStep <= 4 ? previewStep : 1);
  // Reopening the shortcut should return to details without reloading unsaved edits.
  const editStartStep = isManagingPlan ? 4 : isManagingBookings ? 3
    : auth.isAuthenticated && searchParams.get("step") === "2" ? 2 : 1;
  useEffect(() => {
    if (!editSlug || quickEdit) return;
    setStep(editStartStep);
    if (editStartStep === 2) window.scrollTo(0, 0);
  }, [editSlug, quickEdit, editStartStep, navigationKey]);
  const [form, setForm] = useState(() => {
    const legacy = isOnboarding && auth.isAuthenticated ? getListingOnboardingDraft() : null;
    const savedDraft = legacy?.email && legacy.email.trim().toLowerCase() === auth.email?.trim().toLowerCase() ? legacy : null;
    return normalizeListingLocationFields({
      ...(previewStep ? demoForm : initialForm),
      ...(savedDraft || {}),
      tier:
        requestedTier === "free" || requestedTier === "classified"
          ? requestedTier
          : savedDraft?.tier || (previewStep ? demoForm.tier : initialForm.tier),
    });
  });
  const freeMeeting = isFreeMeetingPricing(form.bookingType, form.bookingPriceUnit);
  const [customMaximumSelected, setCustomMaximumSelected] = useState(false);
  const [invalidMaximumDraft, setInvalidMaximumDraft] = useState(null);
  const minimumMeetingMinutes = Number(form.bookingDurationMinutes) || 30;
  const meetingMaximumEntry = invalidMaximumDraft ?? form.bookingMaxDurationMinutes;
  const showCustomMeetingMaximum = customMaximumSelected ||
    !meetingMaximumPresets.some(([minutes]) => minutes === Number(form.bookingMaxDurationMinutes));
  const meetingMaximumError = form.bookingEnabled && !isRentalBookingType(form.bookingType) &&
    !isValidMeetingMaximum(meetingMaximumEntry, minimumMeetingMinutes)
    ? `Enter a whole number from ${minimumMeetingMinutes} to ${MAX_MEETING_DURATION_MINUTES.toLocaleString("en-US")} minutes.`
    : "";
  const [account, setAccount] = useState(() => {
    const recovered = !previewStep && !isEditing && !auth.isAuthenticated
      ? getListingAccountRecovery(activeDraftId)?.account
      : null;
    return {
      name: previewStep ? "James Local Fruits" : recovered?.name || "",
      email: previewStep ? "owner@jameslocalfruits.dm" : recovered?.email || "",
      password: previewStep ? "Preview123!" : "",
      confirmPassword: previewStep ? "Preview123!" : "",
      agree: previewStep ? true : Boolean(recovered?.agree),
    };
  });
  // Mobile in-app browsers can populate native inputs without dispatching the
  // React events used by controlled fields. Keep the last DOM-backed account
  // snapshot available after step 1 unmounts so final submission cannot fall
  // back to an older `agree: false` render.
  const latestAccount = useRef(account);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [requiredAttentionStep, setRequiredAttentionStep] = useState(null);
  const [coverPhotoError, setCoverPhotoError] = useState("");
  const [validatingCover, setValidatingCover] = useState(false);
  const coverRequest = useRef(0);
  const [quickMedia, setQuickMedia] = useState(null);
  const [quickCrop, setQuickCrop] = useState("");
  const [quickLoadAttempt, setQuickLoadAttempt] = useState(0);
  const quickSaving = useRef(false);
  const quickMounted = useRef(false);
  const [listingId, setListingId] = useState(null);
  const [savedTier, setSavedTier] = useState(null);
  const [savedContact, setSavedContact] = useState(null);
  const [loadingExisting, setLoadingExisting] = useState(isEditing);
  const [loadError, setLoadError] = useState(null);
  // Set once a Classified submission successfully creates the (unpaid)
  // listing post — switches the page over to the payment step below
  // instead of the plain "submitted" thank-you screen. A Free submission
  // never sets this and goes straight to `submitted`.
  const [pendingPayment, setPendingPayment] = useState(null); // { listingId } | null
  const [listingResult, setListingResult] = useState(null);
  const [paymentResult, setPaymentResult] = useState(null);
  const listingStarted = useRef(false);
  const [draftStarted, setDraftStarted] = useState(false);
  const [loadedLocalDraft, setLoadedLocalDraft] = useState("");
  const [guestDraftResumeStep, setGuestDraftResumeStep] = useState(null);
  const [savingAndExiting, setSavingAndExiting] = useState(false);
  const [localDraftError, setLocalDraftError] = useState("");
  const [localDraftOwner, setLocalDraftOwner] = useState(draftOwner);
  const [guestDrafts, setGuestDrafts] = useState([]);
  const draftFinished = useRef(false);
  const busy = useRef(false);
  const latestForm = useRef(form);
  latestForm.current = form;
  const socialLinks = Object.fromEntries(socialPlatforms.map((platform) => {
    const value = form[platform];
    const saved = savedContact?.[platform];
    const retainedLegacyLink = value === saved && /^https?:\/\//i.test(saved);
    return [platform, normalizeListingSocialLink(platform, value) ?? (retainedLegacyLink ? saved : null)];
  }));
  const invalidSocialPlatforms = socialPlatforms.filter((platform) => socialLinks[platform] === null);
  const draftOwnerChanged = Boolean(draftStarted && localDraftOwner
    && localDraftOwner !== GUEST_DRAFT_OWNER && localDraftOwner !== draftOwner);
  const loadingLocalDraft = Boolean(localDraftId && localDraftId !== entryDraftId && loadedLocalDraft !== localDraftId);

  const noteListingStarted = () => {
    if (isEditing || listingStarted.current || previewStep) return;
    listingStarted.current = true;
    setDraftStarted(true);
    trackMarketingEventOnce("listing_started", `listing_${activeDraftId}`, { path: "/listings/submit", eventKey: activeDraftId });
  };

  const progress = listingDraftProgress(form, guestDraftResumeStep ?? step, coverPhotoError, meetingMaximumError);
  const lock = useDraftEditorLock(draftOwner, !isEditing && !previewStep && !submitted && !pendingPayment ? activeDraftId : "");
  const draftSyncEnabled = Boolean(lock === "active" && draftStarted && !isEditing && !previewStep && !loadingLocalDraft &&
    !draftOwnerChanged && !localDraftError && !pendingPayment && !submitted);
  const normalizeDraftStep = useCallback((values, requestedStep) =>
    listingDraftProgress(values, requestedStep, coverPhotoError, meetingMaximumError).step,
  [coverPhotoError, meetingMaximumError]);
  const sync = useListingDraftSync({
    owner: draftOwner, localId: activeDraftId, enabled: draftSyncEnabled,
    form, step: progress.step, progress, setForm, normalize: normalizeListingLocationFields,
    defaults: initialForm, setStep, normalizeStep: normalizeDraftStep,
    busy, finished: draftFinished,
  });
  const { restore, isActive } = sync;
  const requireTwoDescriptionSentences = !isEditing && !sync.contactId;
  const [submissionStage, setSubmissionStage] = useState("");
  useEffect(() => {
    if (draftSyncEnabled && !auth.isAuthenticated) void prepareGallery(form.galleryFiles);
  }, [draftSyncEnabled, auth.isAuthenticated, form.galleryFiles]);
  const bookingOnly = Boolean(sync.contactId || (savedDraftId && listingResult?.stage === "contact" && listingResult.clientDraftId));
  useEffect(() => {
    if (isEditing || previewStep || auth.isAuthenticated || localDraftId || draftStarted) return;
    let active = true;
    getListingDrafts(GUEST_DRAFT_OWNER).then((drafts) => {
      if (active) setGuestDrafts(drafts);
    }).catch(() => {});
    return () => { active = false; };
  }, [auth.isAuthenticated, draftStarted, isEditing, localDraftId, previewStep]);

  useEffect(() => {
    if (lock !== "active" || isEditing || previewStep || !localDraftId || localDraftId === entryDraftId
      || localDraftId === loadedLocalDraft || !draftOwner || draftOwnerChanged) return;
    let active = true;
    setLocalDraftError("");
    // An explicitly opened guest draft can follow its owner through sign-in in this browser.
    getListingDraft(draftOwner, localDraftId).then((draft) => {
      if (!draft && draftOwner !== GUEST_DRAFT_OWNER) return getListingDraft(GUEST_DRAFT_OWNER, localDraftId);
      return draft;
    }).then((draft) => {
      if (!active) return;
      if (!draft) {
        setLocalDraftError("This draft is unavailable in this browser or belongs to a different account.");
        return;
      }
      const restored = normalizeListingLocationFields({ ...initialForm, ...restoreListingDraftForm(draft.form) });
      setForm(restored);
      const restoredStep = listingDraftProgress(restored, draft.progress?.step || 1, false, false).step;
      if (!auth.isAuthenticated) {
        const recovered = getListingAccountRecovery(localDraftId)?.account;
        const restoredAccount = {
          name: recovered?.name || "",
          email: recovered?.email || "",
          password: "",
          confirmPassword: "",
          agree: Boolean(recovered?.agree),
        };
        latestAccount.current = restoredAccount;
        setAccount(restoredAccount);
      }
      const resumeAfterPassword = !auth.isAuthenticated && restoredStep > 1;
      setGuestDraftResumeStep(resumeAfterPassword ? restoredStep : null);
      setStep(resumeAfterPassword ? 1 : restoredStep);
      setLoadedLocalDraft(localDraftId);
      setLocalDraftOwner(draft.owner);
      restore(draft);
      listingStarted.current = true;
      setDraftStarted(true);
      trackMarketingEventOnce("listing_draft_resumed", `listing_resume_${localDraftId}`, { path: "/listings/submit", eventKey: localDraftId });
    }).catch(() => {
      if (active) setLocalDraftError("We couldn't open your listing draft in this browser.");
    });
    return () => { active = false; };
  }, [auth.isAuthenticated, draftOwner, draftOwnerChanged, entryDraftId, isEditing, loadedLocalDraft, localDraftId, lock, previewStep, restore]);

  useEffect(() => {
    if (!draftSyncEnabled || busy.current || draftFinished.current || savedDraftId || localDraftId) return;
    const params = new URLSearchParams(searchParams);
    params.set("draft", activeDraftId);
    setSearchParams(params, { replace: true });
  }, [activeDraftId, draftSyncEnabled, savedDraftId, localDraftId, searchParams, setSearchParams]);
  useEffect(() => () => {
    coverRequest.current += 1;
    const current = latestForm.current;
    [current.logoPreview, current.photoPreview, ...current.galleryPreviews].forEach((url) => {
      if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
    });
  }, []);
  // Once a batch is confirmed, drop only the blob URLs that the next
  // render no longer displays. Keep replacement photos selected mid-upload.
  useEffect(() => {
    const urls = [form.logoPreview, form.photoPreview, ...form.galleryPreviews];
    return () => {
      const next = latestForm.current;
      const kept = [next.logoPreview, next.photoPreview, ...next.galleryPreviews];
      for (const url of urls) {
        if (url?.startsWith("blob:") && !kept.includes(url)) URL.revokeObjectURL(url);
      }
    };
  }, [form.logoPreview, form.photoPreview, form.galleryPreviews]);

  useEffect(() => {
    if (quickEdit || !isEditing || loadingExisting || !listingId || !editRecoveryKey || draftFinished.current) return;
    saveListingEditRecovery(editRecoveryKey, form);
  }, [editRecoveryKey, form, isEditing, listingId, loadingExisting, quickEdit]);

  useEffect(() => {
    if (isEditing || auth.isAuthenticated || previewStep || loadingLocalDraft || localDraftError || draftFinished.current) return;
    saveListingAccountRecovery(activeDraftId, account);
  }, [account, activeDraftId, auth.isAuthenticated, isEditing, loadingLocalDraft, localDraftError, previewStep]);

  useEffect(() => {
    if (quickEdit) return;
    const preserveLatestValues = () => {
      if (isEditing && listingId && editRecoveryKey && !draftFinished.current) {
        saveListingEditRecovery(editRecoveryKey, latestForm.current);
      }
    };
    window.addEventListener("pagehide", preserveLatestValues);
    return () => window.removeEventListener("pagehide", preserveLatestValues);
  }, [editRecoveryKey, isEditing, listingId, quickEdit]);

  useEffect(() => {
    if (!savedDraftId || !auth.isAuthenticated) return;
    let active = true;
    setLoadingExisting(true);
    setLoadError(null);
    const controller = new AbortController();
    resumeSavedListingDraft(savedDraftId, { signal: controller.signal }).then(async (draft) => {
      if (!active || !isActive()) return;
      if (Number(draft.id) !== Number(savedDraftId) || !draft.form) throw new Error("Invalid saved listing.");
      const location = listingLocationFormFields(draft.form);
      const draftForm = { ...initialForm, ...draft.form, locationArea: location.area, locationCountry: location.country };
      setListingId(draft.id);
      setListingResult(draft);
      if (draft.stage === "details") {
        // Resume the canonical client ID on every device. If this browser
        // already has a copy, reconcile it before issuing any further writes.
        const id = isListingDraftId(draft.clientDraftId) ? draft.clientDraftId : entryDraftId;
        const local = await getListingDraft(draftOwner, id);
        if (!active || !isActive()) return;
        if (local) {
          navigate(`/listings/submit?draft=${encodeURIComponent(id)}`, { replace: true });
          return;
        }
        if (draft.revision && isListingDraftId(draft.clientDraftId)) restore(null, draft);
        else restore({ id, progress: { savedListingId: draft.id, writeAttempted: true } });
        setResumedClientId(id);
        setForm(draftForm);
        setStep(listingDraftProgress(draftForm, Number(draft.step) || 1, false, false).step);
        listingStarted.current = true;
        setDraftStarted(true);
        return;
      }
      setSavedTier(draftForm.tier);
      if (draft.stage === "payment") {
        setForm(draftForm);
        setPendingPayment({ listingId: draft.id });
        return;
      }
      if (draft.stage !== "contact") throw new Error("This draft is no longer editable.");
      const settings = await getBookingSettings(draft.id);
      if (!active || !isActive()) return;
      setSavedContact(settings);
      const recovered = getListingEditRecovery(editRecoveryKey)?.form;
      setForm({ ...applySavedBookingSettings(draftForm, settings, settings), ...recovered });
      setStep(3);
    }).catch((error) => {
      if (active && isActive()) setLoadError(error.message || "Couldn't open your saved listing draft.");
    }).finally(() => {
      if (active && isActive()) setLoadingExisting(false);
    });
    return () => { active = false; controller.abort(); };
  }, [auth.isAuthenticated, draftOwner, editRecoveryKey, entryDraftId, isActive, navigate, restore, savedDraftId]);
  useEffect(() => {
    if (!quickEdit || !auth.isAuthenticated) return;
    quickMounted.current = true;
    let active = true;
    setLoadingExisting(true);
    setLoadError(null);
    setListingId(null);
    async function loadQuickEditor() {
      const ownedListings = await getMyListings();
      if (!active) return;
      const ownedListing = ownedListings.find((item) => item.slug === editSlug && item.status === "publish" && item.id);
      if (!ownedListing) {
        setLoadError("Only the owner of a published listing can use these shortcuts.");
        return;
      }
      const nextForm = {
        ...initialForm,
        businessName: decodeEntities(ownedListing.title || ""),
        sellProducts: Boolean(ownedListing.sellProducts),
      };
      if (quickPhotos) {
        const media = await getListingMedia(ownedListing.id);
        if (!active) return;
        const gallery = (media.gallery || []).filter((photo) => photo?.url);
        setQuickMedia(media);
        setForm({
          ...nextForm,
          logoPreview: media.logo || "",
          logoPosition: media.logoPosition || "center",
          logoZoom: media.logoZoom || 1,
          photoPreview: media.coverPhoto || "",
          coverPosition: media.coverPosition || "center",
          coverZoom: media.coverZoom || 1,
          coverFit: normalizeImageFit(media.coverFit === "manual-cover" ? "cover" : media.coverFit, "smart"),
          galleryPreviews: gallery.map(({ url }) => url),
          galleryAltByUrl: Object.fromEntries(gallery.map(({ url, alt }) => [url, alt || ""])),
        });
      } else {
        const settings = await getBookingSettings(ownedListing.id);
        if (!active) return;
        setForm(applySavedBookingSettings(nextForm, settings, settings));
      }
      setListingId(ownedListing.id);
    }
    loadQuickEditor().catch((error) => {
      if (!active) return;
      setLoadError(quickPhotos && error.payload?.code === "rest_no_route"
        ? "Photo editing requires the latest Connect767 CMS plugin."
        : error.status === 403
          ? "This listing does not belong to you."
          : `Couldn't load ${quickPhotos ? "listing photos" : "booking settings"}. Please try again.`);
    }).finally(() => {
      if (active) setLoadingExisting(false);
    });
    return () => {
      active = false;
      quickMounted.current = false;
    };
  }, [auth.isAuthenticated, editSlug, quickEdit, quickLoadAttempt, quickPhotos]);

  // Edit mode reuses this same wizard, just pre-filled from the existing
  // listing (getListingBySlug returns the same display shape ListingProfile
  // uses, which has enough — categorySlug, contact.*, education/experience,
  // gallery, etc. — to map back into the wizard's flat form state).
  useEffect(() => {
    if (!editSlug || quickEdit) return;
    let cancelled = false;
    Promise.all([
      getListingBySlug(editSlug),
      getMyListings().catch(() => []),
    ])
      .then(([data, ownedListings]) => {
        if (cancelled) return;
        if (!data) {
          setLoadError("Couldn't find this listing.");
          return;
        }
        setListingId(data.id);
        setSavedContact(data.contact);
        const savedSellProducts = savedSellProductsSelection(data, ownedListings || []);
        const savedBookingEnabled = savedBookingSelection(data, ownedListings || []);
        const savedIndustry = savedIndustrySelection(data, ownedListings || []);
        const existingTier = data.badge === "Classified" ? "classified" : "free";
        const recoveredForm = getListingEditRecovery(editRecoveryKey)?.form;
        setSavedTier(existingTier);
        const savedLocation = listingLocationFields(data.location);
        setForm((f) => ({
          ...f,
          tier: existingTier,
          businessName: data.title || "",
          category: savedIndustry,
          priceTier: data.price || "",
          description: data.description || "",
          tags: (data.tags || []).join(", "),
          amenities: (data.amenities || []).join(", "),
          location: data.location || "",
          locationArea: savedLocation.area,
          locationCountry: savedLocation.country,
          education: data.education || "",
          degreeType: data.degreeType || "",
          experienceLevel: data.experienceLevel || "",
          yearsExperience: data.yearsExperience || "",
          phone: data.contact?.phone || "",
          email: data.contact?.email || "",
          website: data.contact?.website || "",
          ...socialInputValues(data.contact),
          whatsapp: data.contact?.whatsapp || "",
          logoPreview: data.logo || "",
          logoPosition: data.logoPosition || "center",
          logoZoom: data.logoZoom || 1,
          // Read the real cover field. This used to take gallery[0], which is
          // the cover only by luck — so editing a listing showed an empty
          // cover slot and the owner had to re-upload it every single time,
          // while the logo (which does have its own field) survived fine.
          bookingEnabled: savedBookingEnabled,
          hideContactInfo: Boolean(data.contactHidden),
          bookingType: normalizeBookingType(data.bookingType),
          bookingPrice: ((data.bookingPriceCents || 0) / 100).toFixed(2),
          bookingRentalRateUnit: normalizeRentalRateUnit(data.bookingRentalRateUnit, data.bookingType),
          bookingRateRules: data.bookingRateRules || [],
          bookingDurationMinutes: String(data.bookingDurationMinutes || 30),
          bookingPriceUnit: data.bookingPriceUnit || "appointment",
          bookingMaxDurationMinutes: String(data.bookingMaxDurationMinutes || 120),
          photoPreview: data.coverPhoto || "",
          coverPosition: data.coverPosition || "center",
          coverZoom: data.coverZoom || 1,
          coverFit: data.coverFit || "smart",
          // gallery[0] is the cover once mapListingDetail prepends it, so the
          // gallery previews start after it.
          galleryPreviews: (data.gallery || [])
            .filter((g) => g.src && g.src !== data.coverPhoto)
            .map((g) => g.src),
          galleryAltByUrl: Object.fromEntries((data.gallery || []).filter((entry) => entry.src).map((entry) => [entry.src, entry.alt])),
          sellProducts: savedSellProducts,
          ...(recoveredForm || {}),
        }));
        const bookingSettings = getBookingSettings(data.id)
          .then((settings) => {
            if (cancelled) return;
            const contact = Object.fromEntries(socialPlatforms.map((platform) => [
              platform, settings[platform] ?? data.contact?.[platform],
            ]));
            setSavedContact(contact);
            setForm((f) => {
              const serverForm = applySavedBookingSettings(f, settings, contact);
              return recoveredForm ? { ...serverForm, ...recoveredForm } : serverForm;
            });
          })
          .catch(() => {
            // Public listing data still contains enabled/price/duration;
            // only the private meeting URL is unavailable if this fails.
          });
        return bookingSettings;
      })
      .catch(() => {
        if (!cancelled) setLoadError("Couldn't load this listing.");
      })
      .finally(() => {
        if (!cancelled) setLoadingExisting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [editRecoveryKey, editSlug, quickEdit]);

  useEffect(() => {
    if (!isManagingBookings || loadingExisting || step !== 3) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById("booking-settings")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isManagingBookings, loadingExisting, step]);

  const handleQuickSave = async () => {
    if (!auth.isAuthenticated || !listingId || quickSaving.current || validatingCover || (quickPhotos && !quickMedia)) return;
    setSubmitError(null);
    if (quickPhotos && coverPhotoError) {
      setSubmitError("Choose a valid cover photo before saving.");
      return;
    }
    if (quickBookings) {
      if (meetingMaximumError) {
        setRequiredAttentionStep(3);
        setSubmitError(meetingMaximumError);
        return;
      }
      if (form.bookingEnabled && !freeMeeting && (!form.bookingPrice.trim()
        || !Number.isFinite(Number(form.bookingPrice)) || Number(form.bookingPrice) < 0 || Number(form.bookingPrice) > 100000)) {
        setSubmitError("Enter a booking price from $0 to $100,000.");
        return;
      }
      if (form.bookingEnabled && hasPaidBookingRate(form) && !hasCompletePayoutDetails(form)) {
        setRequiredAttentionStep(3);
        setSubmitError("Complete the required payout information before saving paid bookings.");
        return;
      }
    }

    quickSaving.current = true;
    setSubmitting(true);
    try {
      if (quickPhotos) await saveListingMedia(listingId, form, quickMedia);
      else await saveBookingSettings(listingId, form);
      if (quickMounted.current) {
        navigate(quickReturnTo, { replace: true, state: { listingQuickEditSaved: quickEdit } });
      }
    } catch (error) {
      if (quickMounted.current) {
        setSubmitError(error.message || `Couldn't save ${quickPhotos ? "your photos" : "booking settings"}. Please try again.`);
      }
    } finally {
      quickSaving.current = false;
      if (quickMounted.current) setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (busy.current || submitting || savingAndExiting || sync.conflict || sync.missing || !isActive() || validatingCover) return;
    setSubmitError(null);
    const submittedAccount = !isEditing && !auth.isAuthenticated
      ? accountFromVisibleControls(latestAccount.current)
      : account;
    if (submittedAccount !== account) {
      latestAccount.current = submittedAccount;
      setAccount(submittedAccount);
    }
    const missingBusinessFields = [
      [form.tier, "Listing plan"],
      [form.businessName.trim(), "Listing name"],
      [findIndustry(form.category), "Industry"],
      [form.priceTier, "Price tier"],
      [!isDegreeTypeMissing(form), "Degree Type"],
      [!listingDescriptionError(form.description, requireTwoDescriptionSentences), DESCRIPTION_LABEL],
      [hasValidRequiredYears(form.yearsExperience), "Years of experience (0–80)"],
      [hasCompleteListingLocation(form.location), "Location (city/state/parish and country)"],
    ]
      .filter(([value]) => !value)
      .map(([, label]) => label);
    if (missingBusinessFields.length) {
      setStep(2);
      setRequiredAttentionStep(2);
      setSubmitError(`Complete all required fields: ${missingBusinessFields.join(", ")}.`);
      return;
    }
    if (!hasValidEmail(form.email)) {
      setStep(3);
      setSubmitError("Enter a valid email address.");
      return;
    }
    if (invalidSocialPlatforms.length) {
      setStep(3);
      setRequiredAttentionStep(3);
      setSubmitError("Check the highlighted social profile details.");
      return;
    }
    if (coverPhotoError) {
      setStep(3);
      setSubmitError("Choose a valid cover photo before submitting.");
      return;
    }
    if (meetingMaximumError) {
      setStep(3);
      setRequiredAttentionStep(3);
      setSubmitError(meetingMaximumError);
      return;
    }
    if (!hasCompletePayoutDetails(form)) {
      setStep(3);
      setSubmitError("Complete the required payment and payout information before submitting.");
      return;
    }
    if (!isEditing && !auth.isAuthenticated) {
      if (!submittedAccount.name.trim() || !hasValidEmail(submittedAccount.email)) {
        setStep(1);
        setSubmitError("Enter your account name and a valid account email.");
        return;
      }
      if (submittedAccount.password.length < 8 || submittedAccount.password !== submittedAccount.confirmPassword) {
        setStep(1);
        setSubmitError("Use a password of at least 8 characters and confirm it correctly.");
        return;
      }
      if (!submittedAccount.agree) {
        setStep(1);
        setSubmitError("Accept the Terms and Privacy Policy to create your account.");
        return;
      }
    }
    busy.current = true;
    setSubmitting(true);
    setSubmissionStage(isEditing ? "Saving your changes…" :
      sync.account === "uploading" ? "Finishing photo upload…" : "Saving the latest details…");
    let listing = { ...form, ...socialLinks };
    let legacyCreation = false;
    try {
      if (isEditing) {
        const contact = savedDraftId && listingResult?.stage === "contact" && listingResult.clientDraftId;
        const updated = contact
          ? await saveBookingSettings(listingId, listing, {
            completeDraft: true, baseRevision: listingResult.revision, clientDraftId: listingResult.clientDraftId,
            signal: sync.signal,
          }).then((settings) => ({ ...listingResult, status: settings.listingStatus, publicationPending: settings.publicationPending }))
          : await updateListing(listingId, listing, { completeDraft: Boolean(savedDraftId), signal: sync.signal });
        if (!isActive()) return;
        draftFinished.current = true;
        removeListingEditRecovery(editRecoveryKey);
        notifyListingPublished(updated);
        if (savedDraftId) setListingResult(updated);
        if (!contact && savedTier && form.tier !== savedTier) {
          const tierResult = await setListingTier(listingId, form.tier);
          if (!isActive()) return;
          notifyListingPublished(tierResult);
          if (tierResult?.paymentRequired) {
            setPendingPayment({ listingId, publishedUpgrade: updated?.status === "publish" && savedTier === "free" });
            return;
          }
          setSavedTier(form.tier);
        }
        if (savedDraftId && form.tier === "classified" && updated?.status === "draft") {
          setPendingPayment({ listingId });
          return;
        }
        setSubmitted(true);
        return;
      }
      const meta = auth.isAuthenticated ? await sync.sync("submit") : { clientDraftId: activeDraftId };
      if (!meta || !isActive()) return;
      if (!auth.isAuthenticated) registration.current = submittedAccount.email.trim().toLowerCase();
      // A queued upload may have completed after the click. Send its
      // acknowledged URLs and the latest revision instead of the old files.
      if (auth.isAuthenticated) listing = { ...sync.currentForm(), ...socialLinks };
      else listing.galleryFiles = preparedGallery(form.galleryFiles);
      if (!meta.submittedContactId) {
        const descriptionError = listingDescriptionError(listing.description);
        if (descriptionError) {
          setStep(2);
          setRequiredAttentionStep(2);
          setSubmitError(descriptionError);
          return;
        }
      }
      setSubmissionStage(meta.submittedContactId ? "Saving booking settings…" :
        hasUploads(listing) ? "Uploading photos and submitting your listing…" :
        form.tier === "classified" ? "Saving your listing before payment…" : "Submitting for publication…");
      if (meta.legacy) {
        legacyCreation = true;
        sync.recordLegacy();
      }
      let result;
      if (meta.submittedContactId) {
        // This older CMS already accepted all details and attachments. Only
        // the follow-up booking request remains, even across a reload.
        const settings = await saveBookingSettings(meta.submittedContactId, listing, {
          completeDraft: true, signal: sync.signal,
        });
        result = { id: meta.submittedContactId, status: settings.listingStatus, publicationPending: settings.publicationPending, slug: settings.slug };
      } else if (meta.savedListingId) {
        result = await updateListing(meta.savedListingId, listing, {
          completeDraft: true, baseRevision: meta.revision, clientDraftId: meta.clientDraftId,
          baseForm: meta.baseForm, signal: sync.signal,
        });
      } else {
        result = await submitListing(listing, {
          account: auth.isAuthenticated ? undefined : submittedAccount, clientDraftId: meta.clientDraftId,
          signal: sync.signal,
          onCreated: meta.legacy ? ({ id }) => {
            if (id && isActive()) {
              legacyCreation = false;
              sync.recordLegacy(id);
            }
          } : undefined,
        });
      }
      if (auth.isAuthenticated && !isActive()) return;
      if (!result?.id || (meta.savedListingId && Number(result.id) !== Number(meta.savedListingId))) {
        throw new Error("Your submission could not be confirmed. Check your dashboard before trying again.");
      }
      draftFinished.current = true;
      notifyListingPublished(result);
      setListingResult(result);
      removeListingDraft(activeDraftId, draftOwner).catch(() => {});
      removeListingAccountRecovery(activeDraftId);
      setListingId(result.id);
      completeListingOnboarding();
      if (form.tier === "classified") {
        setPendingPayment({ listingId: result.id });
      } else if (form.sellProducts) {
        navigate(`/dashboard?products=${result.id}#products-services`, { replace: true });
      } else {
        setSubmitted(true);
      }
    } catch (err) {
      registration.current = null;
      draftFinished.current = false;
      if (!isActive() || sync.captureConflict(err)) return;
      if (legacyCreation && [400, 413, 422].includes(err.status)) sync.recordLegacy(null, false);
      if (err.payload?.code === "c767_email_exists") setStep(1);
      if (err.payload?.code === "c767_description_requires_sentences") {
        setStep(2);
        setRequiredAttentionStep(2);
      }
      setSubmitError(err.message || "Something went wrong submitting your listing.");
    } finally {
      busy.current = false;
      setSubmitting(false);
      setSubmissionStage("");
    }
  };
  const saveSpecialRates = async (bookingRateRules) => {
    setForm((current) => ({ ...current, bookingRateRules }));
    if (!isEditing || savedDraftId || !listingId || !isLiveApi) {
      return { deferred: true };
    }
    if (meetingMaximumError) throw new Error(meetingMaximumError);
    await saveBookingSettings(listingId, { ...form, bookingRateRules });
    return { deferred: false };
  };

  const update = (field) => (e) => {
    const { value } = e.target;
    noteListingStarted();
    setForm((current) => {
      const copyToWhatsApp = !isEditing && field === "phone" && current.whatsapp === current.phone;
      return { ...current, [field]: value, ...(copyToWhatsApp && { whatsapp: value }) };
    });
  };

  const updateMinimumMeetingLength = (event) => {
    const nextMinimum = event.target.value;
    const useDraft = invalidMaximumDraft !== null && isValidMeetingMaximum(invalidMaximumDraft, Number(nextMinimum));
    if (useDraft) setInvalidMaximumDraft(null);
    setForm((current) => ({
      ...current,
      bookingDurationMinutes: nextMinimum,
      bookingMaxDurationMinutes: useDraft
        ? invalidMaximumDraft
        : String(Math.max(Number(nextMinimum), Number(current.bookingMaxDurationMinutes) || 0)),
    }));
  };

  const updateCustomMeetingMaximum = (event) => {
    const value = event.target.value;
    const valid = isValidMeetingMaximum(value, minimumMeetingMinutes);
    setCustomMaximumSelected(true);
    setInvalidMaximumDraft(valid ? null : value);
    if (valid) update("bookingMaxDurationMinutes")(event);
  };

  const updateMeetingDetails = (event) => {
    noteListingStarted();
    const details = event.target.value;
    const urlMatch = details.match(/https?:\/\/[^\s]+/i);
    const bookingMeetingUrl = urlMatch?.[0]?.replace(/[),.;]+$/, "") || "";
    const bookingMeetingInstructions = urlMatch
      ? `${details.slice(0, urlMatch.index)}${details.slice((urlMatch.index || 0) + urlMatch[0].length)}`
          .replace(/^\s+|\s+$/g, "")
          .replace(/\n{3,}/g, "\n\n")
      : details.trim();

    setForm((current) => ({
      ...current,
      bookingMeetingDetails: details,
      bookingMeetingUrl,
      bookingMeetingInstructions,
    }));
  };

  const updateListingLocation = (field, value) => {
    noteListingStarted();
    setForm((current) => {
      const next = { ...current, [field]: value };
      return {
        ...next,
        location: listingLocationValue(next.locationArea, next.locationCountry),
      };
    });
  };

  const handleLogoPhotoChange = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    noteListingStarted();
    setForm((current) => {
      if (current.logoPreview?.startsWith("blob:")) {
        URL.revokeObjectURL(current.logoPreview);
      }
      return {
        ...current,
        logoFile: file,
        logoPreview: URL.createObjectURL(file),
        logoPosition: "center",
        logoZoom: 1,
      };
    });
    event.target.value = "";
  };

  const handleCoverPhotoChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const request = ++coverRequest.current;
    const fileError = coverPhotoFileError(file);
    if (fileError) {
      setValidatingCover(false);
      setCoverPhotoError(fileError);
      return;
    }
    setValidatingCover(true);
    try {
      const { width, height } = await readImageDimensions(file);
      if (request !== coverRequest.current) return;
      const dimensionError = coverPhotoDimensionError(width, height);
      if (dimensionError) {
        setCoverPhotoError(dimensionError);
        return;
      }
      setCoverPhotoError("");
      noteListingStarted();
      setForm((current) => {
        if (current.photoPreview?.startsWith("blob:")) URL.revokeObjectURL(current.photoPreview);
        return {
          ...current,
          photoFile: file,
          photoPreview: URL.createObjectURL(file),
          coverFit: "smart",
          coverPosition: "center",
          coverZoom: 1,
        };
      });
    } catch {
      if (request === coverRequest.current) {
        setCoverPhotoError(
          "We couldn't display this image. It may be damaged or use an unsupported format. Choose a different picture.",
        );
      }
    } finally {
      if (request === coverRequest.current) setValidatingCover(false);
    }
  };

  const updateAccount = (field) => (event) => {
    const control = event.currentTarget;
    const nextValue = control.type === "checkbox" ? control.checked : control.value;
    // A checkbox click or another field interaction can be the first event
    // Instagram/Messenger emits after native autofill. Snapshot every visible
    // control before this update redraws the panel and loses those values.
    const nextAccount = {
      ...accountFromVisibleControls(latestAccount.current),
      [field]: nextValue,
    };
    latestAccount.current = nextAccount;
    if (!isEditing && !auth.isAuthenticated && !previewStep) {
      saveListingAccountRecovery(activeDraftId, nextAccount);
    }
    setAccount(nextAccount);
    setSubmitError(null);
    if (requiredAttentionStep === 1) setRequiredAttentionStep(null);
  };

  const canContinue = (accountValue = account) => {
    if (step === 1) {
      const planIsSelected = form.tier === "free" || form.tier === "classified";
      const accountIsComplete =
        isEditing ||
        auth.isAuthenticated ||
        (accountValue.name.trim() &&
          hasValidEmail(accountValue.email) &&
          accountValue.password.length >= 8 &&
          accountValue.password === accountValue.confirmPassword &&
          accountValue.agree);
      return planIsSelected && accountIsComplete;
    }
    if (step === 2) return missingBusinessRequiredFieldIds(form, requireTwoDescriptionSentences).length === 0;
    if (step === 3) {
      return hasValidEmail(form.email) && !invalidSocialPlatforms.length &&
        !coverPhotoError && !meetingMaximumError && hasCompletePayoutDetails(form);
    }
    return true;
  };

  const missingRequiredFieldIds = (accountValue = account) => {
    if (step === 1) {
      const accountFields =
        isEditing || auth.isAuthenticated
          ? []
          : [
              !accountValue.name.trim() && "accountName",
              !hasValidEmail(accountValue.email) && "accountEmail",
              accountValue.password.length < 8 && "accountPassword",
              (!accountValue.confirmPassword || accountValue.password !== accountValue.confirmPassword) && "accountConfirmPassword",
              !accountValue.agree && "accountTerms",
            ].filter(Boolean);
      return [
        !form.tier && "listingTier",
        ...accountFields,
      ].filter(Boolean);
    }
    if (step === 2) {
      return missingBusinessRequiredFieldIds(form, requireTwoDescriptionSentences);
    }
    if (step === 3) {
      return [
        !hasValidEmail(form.email) && "contactEmail",
        ...invalidSocialPlatforms,
        coverPhotoError && "coverPhoto",
        meetingMaximumError && "bookingCustomMaximum",
        ...missingPayoutFieldIds(form),
      ].filter(Boolean);
    }
    return [];
  };

  const goNext = () => {
    const accountForValidation = step === 1 && !isEditing && !auth.isAuthenticated
      ? accountFromVisibleControls(latestAccount.current)
      : account;
    if (accountForValidation !== account) {
      latestAccount.current = accountForValidation;
      setAccount(accountForValidation);
    }
    if (!canContinue(accountForValidation)) {
      const missingFields = missingRequiredFieldIds(accountForValidation);
      setRequiredAttentionStep(step);
      setSubmitError("Complete the highlighted required fields before continuing.");
      window.requestAnimationFrame(() => {
        const firstMissing = document.getElementById(missingFields[0]);
        firstMissing?.focus?.();
        firstMissing?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      });
      return;
    }
    setRequiredAttentionStep(null);
    setSubmitError(null);
    noteListingStarted();
    if (step === 1 && !isEditing) {
      setForm((current) => prefillListingFromAccount(current, auth.isAuthenticated ? auth : accountForValidation));
      if (guestDraftResumeStep !== null) {
        setStep(listingDraftProgress(form, guestDraftResumeStep, coverPhotoError, meetingMaximumError).step);
        setGuestDraftResumeStep(null);
        return;
      }
    }
    setStep((s) => Math.min(4, s + 1));
  };
  const goBack = () => setStep((s) => Math.max(1, s - 1));

  const saveAndExit = async () => {
    if (!draftOwner || draftOwnerChanged || draftFinished.current || busy.current ||
      sync.conflict || sync.missing || !isActive() || validatingCover) return;
    busy.current = true;
    setSavingAndExiting(true);
    const safeOnDevice = await sync.persist("pending");
    try {
      if (!isActive()) return;
      if (!auth.isAuthenticated || !isLiveApi) {
        if (safeOnDevice) navigate(auth.isAuthenticated ? "/dashboard" : "/listings");
        return;
      }
      if (await sync.sync("exit") && isActive()) navigate("/dashboard");
    } catch {
      if (safeOnDevice && isActive()) navigate("/dashboard", { state: { listingDraftSavedOnDevice: true } });
    } finally {
      busy.current = false;
      setSavingAndExiting(false);
    }
  };
  useEffect(() => {
    if (quickEdit && submitError) document.getElementById("listing-quick-edit-error")?.focus();
  }, [quickEdit, submitError]);

  const showAccountRequiredErrors = requiredAttentionStep === 1;
  const showBusinessRequiredErrors = requiredAttentionStep === 2;
  const descriptionError = showBusinessRequiredErrors
    ? listingDescriptionError(form.description, requireTwoDescriptionSentences)
    : "";
  const showPayoutRequiredErrors = requiredAttentionStep === 3;
  const planIsMissing = showAccountRequiredErrors && !form.tier;
  const contactEmailIsInvalid = requiredAttentionStep === 3 && !hasValidEmail(form.email);
  const degreeTypeEnabled = requiresDegreeType(form);
  const degreeTypeError = showBusinessRequiredErrors && isDegreeTypeMissing(form)
    ? "Enter a degree type for the selected degree level."
    : "";
  const industryIsMissing = !findIndustry(form.category);
  const locationFields = listingLocationFormFields(form);
  const locationAreaIsIncomplete = !String(locationFields.area || "").trim();
  const locationCountryIsIncomplete = !String(locationFields.country || "").trim();

  if (quickEdit && !auth.isAuthenticated) return <Navigate to={quickSignInHref} replace />;

  if ((savedDraftId || (localDraftId && localDraftError) || draftOwnerChanged) && !auth.isAuthenticated) {
    return (
      <div className="mx-auto max-w-lg px-4 pb-20 pt-28 text-center">
        <h1 className="mb-4 font-heading text-2xl text-foreground-950">Sign in to resume your listing</h1>
        <Button to={signInHref}>Sign in</Button>
      </div>
    );
  }

  if (localDraftError || (requestedDraft && !localDraftId) || (draftOwnerChanged && !isEditing)) {
    return (
      <div className="mx-auto max-w-lg px-4 pb-20 pt-28 text-center">
        <ErrorState message={localDraftError || "This listing draft is unavailable."} />
        <Link className="text-sm text-primary-800 underline" to="/dashboard">Back to dashboard</Link>
      </div>
    );
  }

  if (lock === "blocked") {
    return <div className="mx-auto max-w-lg px-4 pb-20 pt-28 text-center" role="status">
      <h1 className="mb-4 font-heading text-2xl">This draft is open in another tab</h1>
      <p>Save and close the other editor to continue here. This page will refresh automatically.</p>
    </div>;
  }
  if ((isEditing && loadingExisting) || loadingLocalDraft || lock === "loading") {
    return <Spinner className="pt-16 md:pt-20 min-h-[60vh]" />;
  }

  if (isEditing && loadError) {
    return (
      <div className="pt-16 md:pt-20">
        <ErrorState message={loadError} onRetry={quickEdit ? () => setQuickLoadAttempt((current) => current + 1) : undefined} />
        {quickEdit && <div className="mx-auto max-w-lg px-4 pb-8 text-center">
          <Link to={quickReturnTo} className="text-sm font-semibold text-primary-800 underline underline-offset-4">{quickReturnLabel}</Link>
        </div>}
      </div>
    );
  }

  if (pendingPayment) {
    return (
      <ClassifiedPaymentStep
        listingId={pendingPayment.listingId}
        businessName={form.businessName}
        isPrivateDraft={listingResult?.status === "draft"}
        publishedUpgrade={pendingPayment.publishedUpgrade}
        onDone={(result) => {
          notifyListingPublished(result);
          setPaymentResult(result || (pendingPayment.publishedUpgrade ? { listingStatus: "publish", status: "unpaid" } : null));
          setPendingPayment(null);
          if (result?.status === "paid" && form.sellProducts && listingId) {
            navigate(`/dashboard?products=${listingId}#products-services`, { replace: true });
          } else {
            setSubmitted(true);
          }
        }}
      />
    );
  }

  if (submitted) {
    const confirmation = listingSubmissionConfirmation({
      isEditing: isEditing && !savedDraftId,
      tier: form.tier,
      listingStatus: paymentResult ? paymentResult.listingStatus : listingResult?.status,
      paymentStatus: paymentResult?.status,
      publicationPending: paymentResult?.publicationPending ?? listingResult?.publicationPending,
    });
    return (
      <div className="pt-16 md:pt-20">
        <div className="w-full px-4 md:px-8 lg:px-12 py-24">
          <div className="max-w-lg mx-auto text-center">
            <div className="w-16 h-16 mx-auto flex items-center justify-center rounded-full bg-primary-100 text-primary-600 mb-6">
              <i className="ri-check-line text-3xl" />
            </div>
            <h1 className="font-heading text-3xl font-light text-foreground-950 mb-3">
              {confirmation.title}
            </h1>
            <p className="text-sm text-foreground-600 font-label mb-8">
              {isEditing && !savedDraftId ? (
                <>
                  <span className="font-semibold">{form.businessName}</span> has been updated.
                </>
              ) : (
                <>
                  Thanks for adding <span className="font-semibold">{form.businessName}</span> to
                  Connect767.
                </>
              )}{" "}
              {confirmation.message}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {form.sellProducts && listingId && (
                <Button
                  to={`/dashboard?products=${listingId}#products-services`}
                  icon="ri-store-2-line"
                >
                  Add products to sell
                </Button>
              )}
              {(paymentResult?.publicationPending ?? listingResult?.publicationPending) ? (
                <Button to="/dashboard" icon="ri-arrow-right-line">Check status</Button>
              ) : (
                <Button to="/listings" variant={form.sellProducts && listingId ? "outline" : "primary"} icon="ri-arrow-right-line">
                  Browse the directory
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pt-16 md:pt-20">
      {coverPhotoError && step === 3 && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed top-20 right-4 md:right-8 z-50 flex w-[min(26rem,calc(100vw-2rem))] items-start gap-3 rounded-xl border border-red-200 bg-background-50 p-4 text-sm text-red-700 shadow-xl"
        >
          <i className="ri-error-warning-line mt-0.5 text-lg flex-shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-red-800">Cover photo needs attention</p>
            <p className="mt-1 leading-relaxed">{coverPhotoError}</p>
          </div>
          <button
            type="button"
            aria-label="Dismiss cover photo error"
            onClick={() => setCoverPhotoError("")}
            className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-red-700 hover:bg-red-100 cursor-pointer"
          >
            <i className="ri-close-line" />
          </button>
        </div>
      )}
      {!quickEdit && <div className="w-full border-b border-background-200/70 bg-background-50 px-3 py-4 sm:px-4 sm:py-6 md:px-8 lg:px-12">
        <div className={`${step === 1 ? "max-w-4xl" : step === 4 ? "max-w-2xl" : "max-w-3xl"} mx-auto`}>
          {isOnboarding && (
            <div className="mb-5 rounded-2xl border border-primary-200 bg-primary-50/80 px-4 py-4 sm:px-5">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-background-50">
                  <i className="ri-store-2-line" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary-800">Account created · Listing in progress</p>
                  <h1 className="mt-1 font-heading text-xl font-medium text-foreground-950">Now create your first listing</h1>
                  <p className="mt-1 text-xs leading-relaxed text-foreground-600">Pick a plan and finish your listing. You can come back to your draft from your dashboard.</p>
                </div>
              </div>
            </div>
          )}
          <div className="flex items-center gap-3 mb-2">
            {!isOnboarding && (
              <>
                <Link
                  className="text-xs font-label text-foreground-500 hover:text-foreground-800 cursor-pointer flex items-center gap-1"
                  to="/listings"
                >
                  <i className="ri-arrow-left-line" />
                  Directory
                </Link>
                <span className="text-foreground-300">/</span>
              </>
            )}
            <span className="text-xs font-label text-foreground-800 font-medium">
              {savedDraftId || (localDraftId && localDraftId !== entryDraftId) ? "Resume Listing" : isEditing ? "Edit Listing" : isOnboarding ? "Create Your Free Listing" : "Submit a Listing"}
            </span>
          </div>
          <StepIndicator current={step} />
          {!auth.isAuthenticated && !isEditing && !draftStarted && !localDraftId && guestDrafts.length > 0 && (
            <section className="mt-4 rounded-xl border border-background-200 bg-background-50 p-3 text-sm" aria-labelledby="guest-listing-drafts">
              <h2 id="guest-listing-drafts" className="font-semibold">Unfinished listings on this device</h2>
              <ul className="mt-2 space-y-1">
                {guestDrafts.map((draft) => (
                  <li key={draft.id}>
                    <Link to={draft.href} className="font-semibold text-primary-800 underline underline-offset-4">Resume {draft.title}</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {draftSyncEnabled && (
            <ListingDraftStatus sync={sync} form={form} disabled={submitting || savingAndExiting || validatingCover} onExit={saveAndExit} />
          )}
          {bookingOnly && (
            <p className="mt-3 rounded-lg bg-primary-50 p-3 text-sm text-primary-900" role="status">
              Listing details and photos already submitted. Only booking and payout setup remains.
            </p>
          )}
        </div>
      </div>}

      <div role="status" aria-live="polite" aria-atomic="true" className="fixed left-1/2 top-20 z-50 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 md:top-24">
        {submitting && submissionStage && (
          <div className="flex items-center gap-3 rounded-2xl border border-primary-200 bg-background-50 px-5 py-3 text-sm font-semibold text-primary-900 shadow-lg">
            <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-2 border-primary-200 border-t-primary-700 motion-safe:animate-spin" />
            {submissionStage}
          </div>
        )}
      </div>
      <div inert={Boolean(sync.conflict || sync.missing || submitting || savingAndExiting)} className={quickEdit ? "w-full px-4 pb-24 pt-5 sm:pt-8 md:px-8 xl:pb-10" : "w-full px-3 py-5 sm:px-4 sm:py-10 md:px-8 lg:px-12"}>
        {quickEdit && (
          <header className="mx-auto mb-5 max-w-4xl sm:mb-6">
            <Link to={quickReturnTo} aria-disabled={submitting || undefined} onClick={(event) => { if (submitting) event.preventDefault(); }} className="mb-4 inline-flex min-h-9 items-center gap-2 text-sm font-semibold text-primary-800 hover:underline">
              <i className="ri-arrow-left-line" aria-hidden="true" /> {quickReturnLabel}
            </Link>
            <div className="flex items-center gap-3">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-primary-100 text-xl text-primary-800 sm:h-14 sm:w-14">
                <i className={quickPhotos ? "ri-image-edit-line" : "ri-calendar-event-line"} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1 className="break-words font-heading text-3xl font-semibold leading-tight sm:text-4xl">{quickTitle}</h1>
                <p className="mt-0.5 break-words text-sm text-foreground-600">{form.businessName}</p>
              </div>
            </div>
          </header>
        )}
        {/* Keep room for ListingProfile's public max-w-7xl layout within the preview panel. */}
        <div className={`raised-panel mx-auto ${quickEdit ? "max-w-4xl" : stepWidths[step]}`}>
          {step === 1 && (
            <section>
              <h1 className="mb-2 font-heading text-2xl font-light leading-tight text-foreground-950 sm:mb-3 sm:text-3xl md:text-4xl">
                Create your <span className="text-accent-500 italic">listing</span>
              </h1>
              <p className="mb-6 text-xs text-foreground-600 font-label sm:mb-8 sm:text-sm">
                Get discovered on Connect767.
              </p>
              <div id="listingTier" tabIndex="-1" className="flex flex-wrap items-center gap-3 scroll-mt-28">
                <h2 className="font-heading text-xl font-light text-foreground-950 sm:text-2xl">
                  Choose your <span className="text-accent-600 italic">listing plan</span>
                </h2>
                <span className="rounded-full bg-accent-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-accent-700">
                  Required
                </span>
              </div>
              <div className="mb-4 sm:mb-5" />
              <div className={`rounded-2xl transition-all ${planIsMissing ? "border-2 border-red-500 bg-red-50/40 p-3 ring-4 ring-red-200 shadow-[0_0_0_7px_rgba(254,202,202,0.45),0_16px_36px_rgba(220,38,38,0.14)]" : ""}`}>
                <ListingTierCards
                  compact
                  selectedTier={form.tier}
                  onSelect={(tier) => {
                    noteListingStarted();
                    setForm((f) => ({ ...f, tier }));
                  }}
                  className="w-full gap-3 sm:gap-4"
                />
              </div>
              {planIsMissing && (
                <p role="alert" className="mt-3 flex items-center gap-2 text-sm font-semibold text-red-700">
                  <i className="ri-error-warning-fill" aria-hidden="true" /> Select a listing plan before continuing.
                </p>
              )}
              {!isEditing && !auth.isAuthenticated && (
                <OwnerAccountPanel key={activeDraftId} account={account} onChange={updateAccount} signInHref={signInHref} showRequiredErrors={showAccountRequiredErrors} resumingDraft={guestDraftResumeStep !== null} />
              )}
            </section>
          )}

          {step === 2 && (
            <section>
              <h1 className="mb-2 font-heading text-2xl font-light leading-tight text-foreground-950 sm:mb-3 sm:text-3xl md:text-4xl">
                Tell us about your <span className="text-accent-500 italic">listing</span>
              </h1>
              <p className="mb-6 text-xs text-foreground-600 font-label sm:mb-8 sm:text-sm">
                Add the details customers need.
              </p>
              <div className="space-y-4 sm:space-y-5">
                <FormField
                  label="Listing Name"
                  htmlFor="businessName"
                  required
                  error={showBusinessRequiredErrors && !form.businessName.trim() ? "Enter a listing name." : ""}
                >
                  <Input
                    id="businessName"
                    placeholder="e.g. Cocoa Palm Bistro or James Brown"
                    value={form.businessName}
                    onChange={update("businessName")}
                    error={showBusinessRequiredErrors && !form.businessName.trim()}
                    aria-invalid={showBusinessRequiredErrors && !form.businessName.trim()}
                    required
                  />
                </FormField>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <FormField
                    label="Industry"
                    htmlFor="category"
                    required
                    error={showBusinessRequiredErrors && industryIsMissing ? "Select an industry to save it to your profile." : ""}
                  >
                    <ListingIndustryPicker
                      id="category"
                      value={form.category}
                      onChange={(category) => {
                        noteListingStarted();
                        setForm((current) => ({ ...current, category }));
                      }}
                      required
                    />
                  </FormField>
                  <FormField
                    label="Price tier"
                    required
                    hint="$ = Budget · $$ = Moderate · $$$ = Premium"
                    error={showBusinessRequiredErrors && !form.priceTier ? "Choose a price tier." : ""}
                  >
                    <div
                      id="priceTier"
                      tabIndex={showBusinessRequiredErrors && !form.priceTier ? -1 : undefined}
                      className={`flex gap-2 rounded-xl transition-all ${showBusinessRequiredErrors && !form.priceTier ? "border-2 border-red-500 bg-red-50/50 p-2 ring-4 ring-red-200 shadow-[0_0_0_6px_rgba(254,202,202,0.45),0_10px_24px_rgba(220,38,38,0.12)]" : ""}`}
                    >
                      {priceChoices.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, priceTier: p }))}
                          className={`flex-1 py-2.5 text-sm font-semibold rounded-lg border cursor-pointer transition-colors ${
                            form.priceTier === p
                              ? "bg-primary-500 text-background-50 border-primary-500"
                              : "bg-background-50 text-foreground-700 border-background-300 hover:bg-background-100"
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </FormField>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <FormField label="Highest Degree Level" htmlFor="education">
                    <Select id="education" value={form.education} onChange={update("education")}>
                      <option value="">Select Highest Degree Level</option>
                      {EDUCATION_CHOICES.map((choice) => (
                        <option key={choice} value={choice}>
                          {choice}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField
                    label="Degree Type"
                    htmlFor="degreeType"
                    hint={!degreeTypeEnabled ? "Select a degree level to enable this field." : undefined}
                    error={degreeTypeError}
                  >
                    <Input
                      id="degreeType"
                      className="disabled:bg-neutral-200"
                      placeholder="e.g. Nursing, Business Administration"
                      value={form.degreeType}
                      onChange={update("degreeType")}
                      disabled={!degreeTypeEnabled}
                      required={degreeTypeEnabled}
                    />
                  </FormField>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  {/* Exact figure alongside the range: the range drives the
                      directory's filters, this is what the profile shows. */}
                  <FormField
                    label="Years of Experience"
                    htmlFor="yearsExperience"
                    hint="Enter the current total once. It will increase automatically each calendar year."
                    required
                    error={showBusinessRequiredErrors && !hasValidRequiredYears(form.yearsExperience) ? "Enter a whole number from 0 to 80." : ""}
                  >
                    <Input
                      id="yearsExperience"
                      type="number"
                      min="0"
                      max="80"
                      placeholder="12"
                      value={form.yearsExperience}
                      onChange={update("yearsExperience")}
                      error={showBusinessRequiredErrors && !hasValidRequiredYears(form.yearsExperience)}
                      aria-invalid={showBusinessRequiredErrors && !hasValidRequiredYears(form.yearsExperience)}
                      required
                    />
                  </FormField>
                </div>
                <div>
                  <FormField
                    label={DESCRIPTION_LABEL}
                    htmlFor="description"
                    required
                    hint={requireTwoDescriptionSentences ? undefined : "Drag the bottom-right corner to make this box bigger"}
                    error={descriptionError}
                  >
                    <Textarea
                      id="description"
                      rows={4}
                      placeholder="Describe the goods or services you offer"
                      value={form.description}
                      onChange={update("description")}
                      error={Boolean(descriptionError)}
                      aria-describedby={requireTwoDescriptionSentences && !descriptionError ? "description-hint" : undefined}
                      required
                    />
                  </FormField>
                  {requireTwoDescriptionSentences && !descriptionError && (
                    <p id="description-hint" className="mt-1.5 text-xs text-foreground-500 font-label">
                      Write at least two complete sentences.
                    </p>
                  )}
                </div>
                <FormField label="Tags" htmlFor="tags">
                  <Input
                    id="tags"
                    placeholder="comma-separated, e.g. farm-to-table, date night"
                    value={form.tags}
                    onChange={update("tags")}
                  />
                </FormField>
                <FormField label="Amenities" htmlFor="amenities" hint="comma-separated, e.g. Parking, WiFi, Wheelchair Accessible">
                  <Input
                    id="amenities"
                    placeholder="e.g. Parking, WiFi, Outdoor Seating"
                    value={form.amenities}
                    onChange={update("amenities")}
                  />
                </FormField>
                <FormField
                  label="Country"
                  htmlFor="locationCountry"
                  required
                  error={showBusinessRequiredErrors && locationCountryIsIncomplete ? "Select a country." : ""}
                >
                  <ListingSearchPicker
                    id="locationCountry"
                    value={form.locationCountry}
                    options={listingCountryOptions}
                    listLabel="Countries and territories"
                    placeholder="Search countries"
                    noResults="No countries found. Try another search."
                    onChange={(country) => updateListingLocation("locationCountry", country)}
                    error={showBusinessRequiredErrors && locationCountryIsIncomplete}
                    aria-invalid={showBusinessRequiredErrors && locationCountryIsIncomplete}
                    required
                  />
                </FormField>
                <FormField
                  label="City, Parish or State"
                  htmlFor="locationArea"
                  required
                  hint="Enter the city, parish or state that should appear on the listing and map."
                  error={showBusinessRequiredErrors && locationAreaIsIncomplete ? "Enter a city, parish or state." : ""}
                >
                  <Input
                    id="locationArea"
                    placeholder="e.g. Roseau"
                    value={form.locationArea}
                    onChange={(event) => updateListingLocation("locationArea", event.target.value)}
                    error={showBusinessRequiredErrors && locationAreaIsIncomplete}
                    aria-invalid={showBusinessRequiredErrors && locationAreaIsIncomplete}
                    required
                  />
                </FormField>
              </div>
            </section>
          )}

          {step === 3 && (
            <section inert={quickEdit && submitting ? true : undefined}>
              {!quickEdit && <>
              <h1 className="mb-2 font-heading text-2xl font-light text-foreground-950 sm:mb-3 sm:text-3xl md:text-4xl">
                Help customers <span className="text-accent-500 italic">connect</span>
              </h1>
              <p className="mb-6 text-xs text-foreground-600 font-label sm:mb-8 sm:text-sm">
                {bookingOnly ? "Review booking and payout settings." : "Add contact details, business tools, and profile images."}
              </p>
              </>}
              <div className="space-y-4 sm:space-y-5">
                {!quickEdit && !bookingOnly && <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
                  <FormField label="Phone" htmlFor="phone">
                    <Input
                      id="phone"
                      name="contactPhone"
                      type="tel"
                      autoComplete="section-listing tel"
                      placeholder="+1 (767) 555-0100"
                      value={form.phone}
                      onChange={update("phone")}
                    />
                  </FormField>
                  <FormField
                    label="WhatsApp"
                    htmlFor="whatsapp"
                    hint={isEditing ? "Shown as a WhatsApp chat link." : "Uses your phone number by default. You can change or clear it."}
                  >
                    <Input
                      id="whatsapp"
                      type="tel"
                      placeholder="+1 (767) 555-0100"
                      value={form.whatsapp}
                      onChange={update("whatsapp")}
                    />
                  </FormField>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
                  <FormField label="Email" htmlFor="contactEmail" required error={contactEmailIsInvalid ? "Enter a valid contact email address." : ""}>
                    <Input
                      id="contactEmail"
                      name="contactEmail"
                      placeholder="hello@yourbusiness.com"
                      type="email"
                      autoComplete="section-listing email"
                      value={form.email}
                      onChange={update("email")}
                      error={contactEmailIsInvalid}
                      aria-invalid={contactEmailIsInvalid || undefined}
                      required
                    />
                  </FormField>
                  <FormField label="Website" htmlFor="website">
                    <Input
                      id="website"
                      name="website"
                      inputMode="url"
                      autoComplete="section-listing url"
                      placeholder="yourbusiness.com"
                      value={form.website}
                      onChange={update("website")}
                    />
                  </FormField>
                </div>
                <fieldset className="space-y-3">
                  <legend className="text-sm font-semibold text-foreground-950">Social profiles</legend>
                  <p className="text-xs text-foreground-600">Enter a username or paste a profile link.</p>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
                    {socialPlatforms.map((platform) => {
                      const label = socialPlatformLabels[platform];
                      return (
                        <FormField
                          key={platform}
                          label={label}
                          htmlFor={platform}
                          error={requiredAttentionStep === 3 && socialLinks[platform] === null ? `Enter a valid ${label} username or profile link.` : ""}
                        >
                          <SocialHandleInput
                            id={platform}
                            prefix={LISTING_SOCIAL_LINK_PREFIXES[platform]}
                            value={form[platform]}
                            onChange={update(platform)}
                            onBlur={() => setForm((current) => ({
                              ...current,
                              [platform]: listingSocialInputValue(
                                platform,
                                normalizeListingSocialLink(platform, current[platform]) ?? current[platform],
                              ),
                            }))}
                          />
                        </FormField>
                      );
                    })}
                  </div>
                </fieldset>

                <FormField label="Storefront products">
                  <div className="rounded-xl border border-background-300 bg-background-50 p-4">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        className="mt-0.5 rounded border-background-300 cursor-pointer"
                        checked={form.sellProducts}
                        onChange={(e) =>
                          setForm((current) => ({ ...current, sellProducts: e.target.checked }))
                        }
                      />
                      <span>
                        <span className="block text-sm font-semibold text-foreground-900">
                          Sell products from this listing
                        </span>
                        <span className="mt-0.5 hidden text-xs text-foreground-600 font-label sm:block">
                          Available to every listing. When you submit this listing, the product
                          editor will open automatically for photos, prices, inventory, shipping,
                          and local-pickup options.
                        </span>
                        <span className="mt-2 flex items-start gap-1.5 text-xs font-semibold text-primary-800">
                          <i className="ri-information-line mt-0.5" aria-hidden="true" />
                          Payout information is required when accepting product payments online.
                        </span>
                      </span>
                    </label>
                    {isEditing && listingId && (
                      <Link
                        to={`/dashboard?products=${listingId}#products-services`}
                        className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-primary-700 hover:text-primary-800"
                      >
                        <i className="ri-store-2-line" />
                        Manage this listing&apos;s products now
                      </Link>
                    )}
                  </div>
                </FormField>

                </>}
                {!quickPhotos && <div id="booking-settings" className="scroll-mt-28">
                  <FormField label={quickBookings ? undefined : "Bookings"}>
                    <label className="flex items-start gap-3 p-4 rounded-lg border border-background-300 hover:border-primary-300 cursor-pointer transition-colors">
                      <input
                        type="checkbox"
                        className="mt-0.5 rounded border-background-300 cursor-pointer"
                        checked={form.bookingEnabled}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            bookingEnabled: e.target.checked,
                            hideContactInfo:
                              e.target.checked && hasPaidBookingRate(f),
                          }))
                        }
                      />
                      <span>
                        <span className="block text-sm font-semibold text-foreground-900">
                          Accept bookings and appointments
                        </span>
                        <span className="mt-0.5 hidden text-xs text-foreground-600 font-label sm:block">
                          Adds a secure booking form to your profile. Choose Free for meetings
                          you approve yourself, or set a price and accept payment online.
                        </span>
                        {!freeMeeting && <span className="mt-2 flex items-start gap-1.5 text-xs font-semibold text-primary-800">
                          <i className="ri-information-line mt-0.5" aria-hidden="true" />
                          Payout information is required when accepting booking payments online.
                        </span>}
                      </span>
                    </label>
                  </FormField>
                  {form.bookingEnabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 rounded-xl border border-primary-200 bg-primary-50/30 p-4">
                    <div className="sm:col-span-2">
                      <FormField
                        label="Booking type"
                        htmlFor="bookingType"
                        hint="Choose an appointment, consultation, or rental type."
                      >
                        <Select id="bookingType" value={form.bookingType} onChange={(event) => setForm((current) => ({
                          ...current,
                          bookingType: event.target.value,
                          bookingRentalRateUnit: bookingRateUnit(event.target.value),
                        }))}>
                          {form.bookingType === "rental" && <option value="rental">Rental stay (existing listing)</option>}
                          {bookingTypeOptions.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </Select>
                      </FormField>
                    </div>
                    {isRentalBookingType(form.bookingType) && (
                      <FormField
                        label="Base billing period"
                        htmlFor="bookingRentalRateUnit"
                        hint="This is how your standard rate is charged and how the final booking total is calculated."
                      >
                        <Select id="bookingRentalRateUnit" value={normalizeRentalRateUnit(form.bookingRentalRateUnit, form.bookingType)} onChange={update("bookingRentalRateUnit")}>
                          {rentalRateUnitOptions.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </Select>
                      </FormField>
                    )}
                    {!freeMeeting && <FormField
                      label={isRentalBookingType(form.bookingType)
                        ? `${bookingRateLabel(form.bookingType, form.bookingRentalRateUnit)} rate (USD)`
                        : form.bookingPriceUnit === "minute"
                          ? "Price per minute (USD)"
                          : form.bookingPriceUnit === "hour"
                            ? "Price per hour (USD)"
                            : "Fixed meeting price (USD)"}
                      htmlFor="bookingPrice"
                      hint={isRentalBookingType(form.bookingType)
                        ? `The total is calculated from the number of ${normalizeRentalRateUnit(form.bookingRentalRateUnit, form.bookingType)}s`
                        : "Enter 0 for a free booking request"}
                    >
                      <Input
                        id="bookingPrice"
                        type="number"
                        min="0"
                        step="0.01"
                        value={form.bookingPrice}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            bookingPrice: e.target.value,
                            hideContactInfo: Number(e.target.value) > 0,
                          }))
                        }
                        placeholder="0.00"
                      />
                    </FormField>}
                    {!isRentalBookingType(form.bookingType) && <>
                      <div className={freeMeeting ? "sm:col-span-2" : undefined}>
                        <FormField
                          label="Meeting pricing"
                          htmlFor="bookingPriceUnit"
                          hint={freeMeeting
                            ? "Customers can request a booking for your approval without paying."
                            : "Offer free meetings or charge a fixed price, by the minute, or by the hour."}
                        >
                          <Select id="bookingPriceUnit" value={form.bookingPriceUnit} onChange={update("bookingPriceUnit")}>
                            <option value="free">Free</option>
                            <option value="appointment">Fixed price per meeting</option>
                            <option value="minute">Price per minute</option>
                            <option value="hour">Price per hour</option>
                          </Select>
                        </FormField>
                      </div>
                      <FormField label="Minimum meeting length" htmlFor="bookingDurationMinutes">
                        <Select id="bookingDurationMinutes" value={form.bookingDurationMinutes} onChange={updateMinimumMeetingLength}>
                          <option value="15">15 minutes</option>
                          <option value="30">30 minutes</option>
                          <option value="45">45 minutes</option>
                          <option value="60">1 hour</option>
                        </Select>
                      </FormField>
                      <div className="space-y-3">
                        <FormField label="Maximum meeting length" htmlFor="bookingMaxDurationMinutes">
                          <Select
                            id="bookingMaxDurationMinutes"
                            value={showCustomMeetingMaximum ? "custom" : form.bookingMaxDurationMinutes}
                            onChange={(event) => {
                              const custom = event.target.value === "custom";
                              setCustomMaximumSelected(custom);
                              if (!custom) {
                                setInvalidMaximumDraft(null);
                                update("bookingMaxDurationMinutes")(event);
                              }
                            }}
                          >
                            {meetingMaximumPresets.filter(([minutes]) => minutes >= minimumMeetingMinutes).map(([minutes, label]) => (
                              <option key={minutes} value={minutes}>{label}</option>
                            ))}
                            <option value="custom">Custom</option>
                          </Select>
                        </FormField>
                        {showCustomMeetingMaximum && (
                          <FormField
                            label="Custom maximum (minutes)"
                            htmlFor="bookingCustomMaximum"
                            hint="For example, 450 minutes is 7 hours 30 minutes. Maximum 24 hours."
                            error={requiredAttentionStep === 3 ? meetingMaximumError : ""}
                            required
                          >
                            <Input
                              id="bookingCustomMaximum"
                              type="number"
                              min={minimumMeetingMinutes}
                              max={MAX_MEETING_DURATION_MINUTES}
                              step="1"
                              placeholder="450"
                              value={meetingMaximumEntry}
                              onChange={updateCustomMeetingMaximum}
                              required
                            />
                          </FormField>
                        )}
                      </div>
                    </>}
                    {!freeMeeting && <BookingRateEditor
                      basePriceCents={Math.max(0, Math.round((Number(form.bookingPrice) || 0) * 100))}
                      rules={form.bookingRateRules}
                      billingPeriod={isRentalBookingType(form.bookingType)
                        ? normalizeRentalRateUnit(form.bookingRentalRateUnit, form.bookingType)
                        : form.bookingPriceUnit}
                      rateLabel={isRentalBookingType(form.bookingType)
                        ? `${bookingRateLabel(form.bookingType, form.bookingRentalRateUnit).toLowerCase()} rate`
                        : form.bookingPriceUnit === "minute"
                          ? "per-minute rate"
                          : form.bookingPriceUnit === "hour"
                            ? "hourly rate"
                            : form.bookingType === "consultation" ? "consultation rate" : "appointment rate"}
                      onChange={(bookingRateRules) => setForm((current) => ({ ...current, bookingRateRules }))}
                      onSave={quickBookings ? undefined : saveSpecialRates}
                      saveWithBookingSettings={quickBookings}
                    />}
                    {hasPaidBookingRate(form) && (
                      <div
                        className="sm:col-span-2 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4"
                        role="note"
                        aria-label="Paid booking privacy notice"
                      >
                        <i className="ri-information-line mt-0.5 text-lg text-amber-700" />
                        <div>
                          <p className="text-sm font-semibold text-amber-950">
                            Paid booking privacy notice
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-amber-900 font-label">
                            When paid bookings are active, all public contact information—including
                            your phone, email, address, website, WhatsApp and social media links—will
                            be hidden. Customers can still contact you through Message Listing Owner
                            or Connect767&apos;s secure booking form. Your details remain saved privately
                            in your account.
                          </p>
                        </div>
                      </div>
                    )}
                    {!isRentalBookingType(form.bookingType) && <div className="sm:col-span-2">
                      <FormField
                        label="Meeting link & attendee instructions"
                        htmlFor="bookingMeetingDetails"
                        hint={freeMeeting
                          ? "Paste the full invitation. Customers receive the link and instructions after you approve the booking."
                          : "Paste the full invitation here. The first HTTPS link is used as the meeting button, and customers receive everything only after payment or confirmation."}
                      >
                        <Textarea
                          id="bookingMeetingDetails"
                          rows={7}
                          maxLength={4000}
                          value={form.bookingMeetingDetails}
                          onChange={updateMeetingDetails}
                          placeholder={"Paste a Zoom, Google Meet, or Teams invitation here.\n\nExample:\nhttps://meet.google.com/...\nTopic, passcode, dial-in details, and arrival instructions."}
                          className="min-h-[180px]"
                        />
                      </FormField>
                    </div>}
                    </div>
                  )}
                  {(quickBookings ? form.bookingEnabled && hasPaidBookingRate(form) : (form.bookingEnabled && !freeMeeting) || form.sellProducts) && (
                    <div className="mt-5">
                      <PayoutSettingsFields
                        form={form}
                        onChange={(field, value) => setForm((current) => ({ ...current, [field]: value }))}
                        forceVisible={form.sellProducts}
                        context={form.sellProducts ? (form.bookingEnabled && hasPaidBookingRate(form) ? "combined" : "storefront") : "booking"}
                        showRequiredErrors={showPayoutRequiredErrors}
                      />
                    </div>
                  )}
                </div>}
                {!quickBookings && !bookingOnly && <div className={quickPhotos ? "grid min-w-0 gap-4 sm:grid-cols-2" : "grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-start sm:gap-x-5"}>
                  <div className={quickPhotos ? "contents" : "space-y-3"}>
                    <div className={quickPhotos ? "min-w-0 rounded-2xl border border-background-200 bg-background-50 p-4 sm:p-5" : ""}>
                      {quickPhotos && <>
                        <h2 className="font-heading text-xl font-semibold">Profile photo</h2>
                        <p className="mb-4 mt-1 text-xs text-foreground-600">Also updates your account avatar.</p>
                      </>}
                    <FormField
                      label={quickPhotos ? undefined : "Profile Photo"}
                      hint={quickPhotos ? undefined : "Your account photo, shared across all listings."}
                    >
                      {!form.logoPreview ? (
                        <label className="flex h-32 w-32 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-full border-2 border-dashed border-background-300 bg-background-100/40 text-center transition-colors hover:border-primary-400">
                            <>
                              <i className="ri-image-add-line text-xl text-foreground-400" />
                              <span className="text-[11px] text-foreground-500 font-label px-3 leading-tight">
                                Upload photo
                              </span>
                            </>
                          <input
                            type="file"
                            accept="image/*"
                            aria-label={quickPhotos ? "Upload profile photo" : undefined}
                            className={quickPhotos ? "sr-only" : "hidden"}
                            onChange={handleLogoPhotoChange}
                          />
                        </label>
                      ) : (
                        <>
                          {quickPhotos && quickCrop !== "logo" ? (
                            <QuickPhotoPreview key={form.logoPreview} src={form.logoPreview} alt="Profile photo" shape="logo" position={form.logoPosition} zoom={form.logoZoom} />
                          ) : <PositionPicker
                            src={form.logoPreview}
                            shape="logo"
                            position={form.logoPosition}
                            zoom={form.logoZoom}
                            onPositionChange={(value) =>
                              setForm((f) => ({ ...f, logoPosition: value }))
                            }
                            onZoomChange={(value) => setForm((f) => ({ ...f, logoZoom: value }))}
                          />}
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-xs font-semibold text-foreground-700 transition-colors hover:border-primary-400 hover:text-primary-800">
                              <i className="ri-image-edit-line text-base" aria-hidden="true" />
                              Change photo
                              <input
                                type="file"
                                accept="image/*"
                                aria-label={quickPhotos ? "Change profile photo" : undefined}
                                className={quickPhotos ? "sr-only" : "hidden"}
                                onChange={handleLogoPhotoChange}
                              />
                            </label>
                            {quickPhotos && (
                              <button type="button" aria-expanded={quickCrop === "logo"} aria-label="Adjust profile photo crop" onClick={() => setQuickCrop((current) => current === "logo" ? "" : "logo")} className="min-h-11 rounded-lg border border-background-300 px-3 text-xs font-semibold hover:bg-background-100">
                                Adjust crop
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label="Remove profile photo"
                              onClick={() =>
                                setForm((current) => {
                                  if (current.logoPreview?.startsWith("blob:")) {
                                    URL.revokeObjectURL(current.logoPreview);
                                  }
                                  return { ...current, logoFile: null, logoPreview: "" };
                                })
                              }
                              className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50"
                            >
                              <i className="ri-delete-bin-line text-base" aria-hidden="true" />
                              Remove photo
                            </button>
                          </div>
                        </>
                      )}
                    </FormField>
                    </div>
                    <div className={quickPhotos ? "order-last min-w-0 rounded-2xl border border-background-200 bg-background-50 p-4 sm:col-span-2 sm:p-5" : ""}>
                      {quickPhotos && <h2 className="mb-3 font-heading text-xl font-semibold">Gallery</h2>}
                    <FormField
                      label={quickPhotos ? undefined : "Gallery"}
                      hint={quickPhotos ? undefined : "Add extra photos to your profile gallery."}
                    >
                      <div className="flex flex-wrap gap-2.5 sm:gap-3">
                        {form.galleryPreviews.map((src, i) => (
                          <div
                            key={src}
                            className="relative size-20 lg:size-24 rounded-lg overflow-hidden border border-background-200/70 group"
                          >
                            <img
                              src={src}
                              alt={`Gallery upload ${i + 1}`}
                              className="w-full h-full object-cover"
                            />
                            <button
                              type="button"
                              aria-label={`Remove gallery photo ${i + 1}`}
                              onClick={() => setForm((f) => {
                                const localIndex = f.galleryPreviews.filter((url) => url.startsWith("blob:")).indexOf(src);
                                if (localIndex !== -1) URL.revokeObjectURL(src);
                                return {
                                  ...f,
                                  galleryFiles: f.galleryFiles.filter((_, idx) => idx !== localIndex),
                                  galleryPreviews: f.galleryPreviews.filter((_, idx) => idx !== i),
                                };
                              })}
                              className={quickPhotos ? "absolute right-1 top-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-foreground-950/80 text-background-50" : "absolute top-1 right-1 w-6 h-6 flex items-center justify-center rounded-full bg-foreground-950/70 text-background-50 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"}
                            >
                              <i className="ri-close-line text-sm" />
                            </button>
                          </div>
                        ))}
                        <label className="size-20 lg:size-24 flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-background-300 hover:border-primary-400 cursor-pointer transition-colors text-center">
                          <i className="ri-add-line text-lg text-foreground-400" />
                          <span className="text-[10px] text-foreground-500 font-label">
                            Add photos
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            aria-label={quickPhotos ? "Add gallery photos" : undefined}
                            className={quickPhotos ? "sr-only" : "hidden"}
                            onChange={(e) => {
                              const files = Array.from(e.target.files || []);
                              if (!files.length) return;
                              noteListingStarted();
                              setForm((f) => ({
                                ...f,
                                galleryFiles: [...f.galleryFiles, ...files],
                                galleryPreviews: [
                                  ...f.galleryPreviews,
                                  ...files.map((file) => URL.createObjectURL(file)),
                                ],
                              }));
                            }}
                          />
                        </label>
                      </div>
                    </FormField>
                    </div>
                  </div>
                  <div className={quickPhotos ? "min-w-0 rounded-2xl border border-background-200 bg-background-50 p-4 sm:p-5" : ""}>
                    {quickPhotos && <>
                      <h2 className="font-heading text-xl font-semibold">Cover photo</h2>
                      <p className="mb-4 mt-1 text-xs text-foreground-600">{COVER_PHOTO_GUIDANCE}</p>
                    </>}
                  <FormField
                    label={quickPhotos ? undefined : "Cover photo"}
                    hint={quickPhotos ? undefined : COVER_PHOTO_GUIDANCE}
                  >
                    {!form.photoPreview ? (
                      <div className="relative w-full group">
                        <label className={`relative flex w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border-2 border-dashed border-background-300 text-center transition-colors hover:border-primary-400 cursor-pointer ${DIRECTORY_COVER_FRAME}`}>
                          <>
                            <i className="ri-image-add-line text-2xl text-foreground-400" />
                            <span className="text-sm text-foreground-600 font-label">
                              Click to upload a photo
                            </span>
                          </>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/gif"
                            aria-label={quickPhotos ? "Upload cover photo" : undefined}
                            className={quickPhotos ? "sr-only" : "hidden"}
                            onChange={handleCoverPhotoChange}
                          />
                      </label>
                      </div>
                    ) : (
                      <>
                        {quickPhotos && quickCrop !== "cover" ? (
                          <QuickPhotoPreview key={form.photoPreview} src={form.photoPreview} alt="Cover photo" shape="cover" position={form.coverPosition} zoom={form.coverZoom} fit={form.coverFit} />
                        ) : <PositionPicker
                          src={form.photoPreview}
                          shape="cover"
                          title={form.businessName}
                          position={form.coverPosition}
                          zoom={form.coverZoom}
                          fit={form.coverFit}
                          onCropChange={(coverFit, { position, zoom }) =>
                            setForm((f) => ({ ...f, coverFit, coverPosition: position, coverZoom: zoom }))
                          }
                        />}
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-xs font-semibold text-foreground-700 transition-colors hover:border-primary-400 hover:text-primary-800">
                            <i className="ri-image-edit-line text-base" aria-hidden="true" />
                            Change photo
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/gif"
                              aria-label={quickPhotos ? "Change cover photo" : undefined}
                              className={quickPhotos ? "sr-only" : "hidden"}
                              onChange={handleCoverPhotoChange}
                            />
                          </label>
                          {quickPhotos && (
                            <button type="button" aria-expanded={quickCrop === "cover"} aria-label="Adjust cover photo crop" onClick={() => setQuickCrop((current) => current === "cover" ? "" : "cover")} className="min-h-11 rounded-lg border border-background-300 px-3 text-xs font-semibold hover:bg-background-100">
                              Adjust crop
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Remove cover photo"
                            onClick={() => {
                              coverRequest.current += 1;
                              setValidatingCover(false);
                              setCoverPhotoError("");
                              setForm((current) => {
                                if (current.photoPreview?.startsWith("blob:")) {
                                  URL.revokeObjectURL(current.photoPreview);
                                }
                                return { ...current, photoFile: null, photoPreview: "" };
                              });
                            }}
                            className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50"
                          >
                            <i className="ri-delete-bin-line text-base" aria-hidden="true" />
                            Remove photo
                          </button>
                        </div>
                      </>
                    )}
                    {coverPhotoError && (
                      <div
                        role="alert"
                        className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"
                      >
                        <i className="ri-error-warning-line mt-0.5 flex-shrink-0" />
                        <span>{coverPhotoError}</span>
                      </div>
                    )}
                  </FormField>
                  </div>
                </div>}
              </div>
            </section>
          )}

          {step === 4 && (
            <div className="mx-auto max-w-2xl">
              <h1 className="mb-2 font-heading text-2xl font-light text-foreground-950 sm:mb-3 sm:text-3xl md:text-4xl">
                Review your <span className="text-accent-500 italic">listing</span>
              </h1>
              <p className="mb-6 hidden text-xs text-foreground-600 font-label sm:mb-10 sm:block sm:text-sm">
                Make sure everything looks right before submitting.
              </p>
              <div className="space-y-3 rounded-2xl border border-background-200/70 bg-background-100/40 p-4 sm:p-5">
                {/* Tier is changeable right here at the end. Previously it was
                    locked in at step 1, so anyone who reconsidered after
                    seeing their finished listing had to abandon the form and
                    start over. */}
                <div className="border-b border-background-200/70 pb-3">
                  <span className="mb-2 block text-sm font-semibold text-foreground-800">Tier</span>
                  {bookingOnly ? (form.tier === "classified" ? "Classified" : "Free Listing") : <ListingTierCards
                    compact
                    selectedTier={form.tier}
                    onSelect={(tier) => setForm((f) => ({ ...f, tier }))}
                    className="gap-3"
                  />}
                  {isEditing && savedTier === "free" && form.tier === "classified" && (
                    <p className="text-[11px] text-foreground-500 font-label mt-2">
                      You may need to complete payment to activate Classified.
                    </p>
                  )}
                </div>
                {[
                  ["Business name", form.businessName || "—"],
                  [
                    "Industry",
                    findIndustry(form.category)
                      ? `${findIndustry(form.category).label} (${findIndustry(form.category).categoryLabel})`
                      : "—",
                  ],
                  ["Price tier", form.priceTier || "—"],
                  ["Highest Degree Level", form.education || "—"],
                  ["Degree Type", form.degreeType || "—"],
                  ["Years of Experience", form.yearsExperience ? `${form.yearsExperience}` : "—"],
                  ["Location", form.location || "—"],
                  ["Phone", form.phone || "—"],
                  ["Email", form.email || "—"],
                  ["Website", form.website || "—"],
                  ["Storefront", form.sellProducts ? "Add products after saving" : "No products selected"],
                ].map(([label, value]) => (
                  <div key={label} className="grid grid-cols-[minmax(7.5rem,0.7fr)_minmax(0,1fr)] items-start gap-x-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-x-4">
                    <span className="text-foreground-600 font-label">{label}</span>
                    <span className="min-w-0 break-words font-semibold text-foreground-900 font-label">
                      {value}
                    </span>
                  </div>
                ))}
                {/* Images shown as thumbnails rather than described in
                    words. These were three text rows reading "Not uploaded" —
                    which was wrong when editing (the check only looked at the
                    File object, never the already-saved image) and was never
                    much use even when right. A picture answers "did that
                    upload, and is it cropped how I want?" in one glance. */}
                <div className="border-t border-background-200/70 pt-3">
                  <span className="mb-2 block text-sm text-foreground-600 font-label">Images</span>
                  <div className="flex flex-wrap items-start gap-4">
                    <div>
                      <span className="text-[11px] font-label text-foreground-500 block mb-1.5">
                        Logo
                      </span>
                      {form.logoPreview ? (
                        <div className="w-16 h-16 rounded-full overflow-hidden border border-background-200/70">
                          <img
                            src={form.logoPreview}
                            alt="Logo"
                            className="w-full h-full object-cover"
                            style={imageCropStyle(form.logoPosition, form.logoZoom)}
                          />
                        </div>
                      ) : (
                        <div className="w-16 h-16 rounded-full border border-dashed border-background-300 flex items-center justify-center">
                          <i className="ri-close-line text-foreground-300" />
                        </div>
                      )}
                    </div>

                    <div>
                      <span className="text-[11px] font-label text-foreground-500 block mb-1.5">
                        Cover photo
                      </span>
                      {form.photoPreview ? (
                        <div className="w-40">
                          <QuickPhotoPreview key={form.photoPreview} src={form.photoPreview} alt="Cover" shape="cover" position={form.coverPosition} zoom={form.coverZoom} fit={form.coverFit} />
                        </div>
                      ) : (
                        <div className={`w-40 rounded-lg border border-dashed border-background-300 flex items-center justify-center ${DIRECTORY_COVER_FRAME}`}>
                          <span className="text-[11px] text-foreground-400 font-label">
                            Not added
                          </span>
                        </div>
                      )}
                    </div>

                    <div>
                      <span className="text-[11px] font-label text-foreground-500 block mb-1.5">
                        Gallery ({form.galleryPreviews.length})
                      </span>
                      {form.galleryPreviews.length ? (
                        <div className="flex flex-wrap gap-1.5 max-w-[168px]">
                          {form.galleryPreviews.slice(0, 6).map((src, i) => (
                            <div
                              key={src || i}
                              className="w-12 h-12 rounded-md overflow-hidden border border-background-200/70"
                            >
                              <img src={src} alt="" className="w-full h-full object-cover" />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-foreground-400 font-label">
                          None added
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {form.description && (
                  <div className="border-t border-background-200/70 pt-3">
                    <span className="text-sm text-foreground-600 font-label block mb-1.5">
                      {DESCRIPTION_LABEL}
                    </span>
                    {/* Matches the live profile, so the review step shows the
                        paragraph breaks the owner actually typed rather than
                        one run-on block. */}
                    <p className="text-sm text-foreground-800 leading-relaxed whitespace-pre-line">
                      {form.description}
                    </p>
                  </div>
                )}

                <div className="flex justify-end border-t border-background-200/70 pt-4">
                  <Button
                    type="button"
                    variant="accent"
                    onClick={handleSubmit}
                    disabled={submitting || savingAndExiting || validatingCover || Boolean(sync.conflict || sync.missing)}
                    icon="ri-check-line"
                  >
                    {submitting
                      ? "Saving…"
                      : isEditing
                        ? "Save changes"
                        : form.sellProducts
                          ? "Save listing & add product"
                          : "Submit Listing"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <details className="group mt-6">
              <summary className="mx-auto flex max-w-2xl cursor-pointer list-none items-center justify-between gap-4 rounded-2xl border-2 border-primary-200 bg-gradient-to-r from-primary-50 to-background-50 px-4 py-4 text-base font-semibold text-primary-900 shadow-[0_12px_30px_rgba(23,84,55,0.12)] transition hover:border-primary-300 hover:shadow-[0_16px_34px_rgba(23,84,55,0.16)] sm:px-5">
                <span className="inline-flex items-center gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-700 text-background-50 shadow-sm">
                    <i className="ri-eye-line text-lg" aria-hidden="true" />
                  </span>
                  Preview Profile
                </span>
                <i className="ri-arrow-down-s-line text-xl transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              {/* ListingProfile remains the real production component. The
                  redesign only collapses it until the owner chooses to view
                  it; no preview behavior or data mapping is replaced. */}
              <div className="mt-4 overflow-hidden rounded-2xl border border-background-200/70 bg-background-50">
                <ListingProfile data={buildPreviewData({ ...form, ...socialLinks })} isPreview />
              </div>
            </details>
          )}

          {step === 4 && !isEditing && (
            <div className="mt-6 flex items-start gap-3 rounded-2xl border border-primary-200 bg-primary-50/70 px-4 py-4 sm:px-5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-background-50">
                <i className="ri-mail-check-line" aria-hidden="true" />
              </span>
              <div>
                <h2 className="font-heading text-lg font-medium text-primary-950">What happens next?</h2>
                <p className="mt-1 text-xs leading-relaxed text-foreground-700 sm:text-sm">
                  {form.tier === "classified"
                    ? "Complete payment after submitting your listing, then check your dashboard for its publication status."
                    : "Submit your Free listing for publication. You can check its status in your dashboard."}
                </p>
              </div>
            </div>
          )}

          {step === 4 && !isLiveApi && <DemoModeNotice className="mt-6" />}

          {step === 4 && form.sellProducts && !isEditing && (
            <div className="mt-6 flex items-start gap-3 rounded-2xl border border-primary-200 bg-primary-50/80 px-4 py-4 sm:px-5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-background-50">
                <i className="ri-store-2-line" aria-hidden="true" />
              </span>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary-800">Next: list your first product</p>
                <p className="mt-1 text-sm leading-relaxed text-foreground-700">
                  Saving this listing will take you directly to the product editor with this storefront selected.
                </p>
              </div>
            </div>
          )}

          {submitError && (
            <div id={quickEdit ? "listing-quick-edit-error" : undefined} tabIndex={quickEdit ? -1 : undefined} role="alert" className="mt-6 flex scroll-mb-36 items-start gap-2 rounded-lg border-2 border-red-400 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800 shadow-[0_0_0_5px_rgba(254,202,202,0.35)]">
              <i className="ri-error-warning-fill mt-0.5 text-red-600" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          {quickEdit ? (
            <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mt-5 flex justify-end gap-2 border-t border-background-200 bg-background-50 px-4 py-3 xl:static xl:px-0">
              <Button variant="outline" onClick={() => navigate(quickReturnTo)} disabled={submitting} className="min-h-11">Cancel</Button>
              <Button onClick={handleQuickSave} disabled={submitting || (quickPhotos && validatingCover)} className="min-h-11">
                {submitting ? "Saving…" : quickPhotos ? "Save photos" : "Save booking settings"}
              </Button>
            </div>
          ) : <div
            id="listing-wizard-actions"
            className={`mt-6 flex items-center sm:mt-10 ${step === 4 ? "mx-auto max-w-2xl justify-start" : "justify-between"}`}
          >
            <Button
              type="button"
              variant="outline"
              disabled={step === 1 || (bookingOnly && step === 3)}
              onClick={goBack}
              icon="ri-arrow-left-line"
              iconPosition="left"
            >
              Back
            </Button>
            {step < 4 ? (
              <Button
                type="button"
                variant="primary"
                onClick={goNext}
                icon="ri-arrow-right-line"
                title={!canContinue() ? "Complete the highlighted required fields to continue" : undefined}
                className={!canContinue() ? "hover:ring-4 hover:ring-red-100" : ""}
              >
                Continue
              </Button>
            ) : null}
          </div>}
        </div>
      </div>
    </div>
  );
}

/**
 * The $40/yr Classified fee, charged right after the wizard creates the
 * (unpaid) listing — see class-stripe-listing-checkout.php. Same
 * card-or-PayPal pattern as ListingProducts.jsx's BuyModal, just against a
 * listingId instead of a vendor product/order id. The verified payment
 * response tells the wizard whether the listing is published.
 */
function ClassifiedPaymentStep({ listingId, businessName, isPrivateDraft, publishedUpgrade, onDone }) {
  const [config, setConfig] = useState(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [clientSecret, setClientSecret] = useState(null);
  const [checkingCard, setCheckingCard] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getCheckoutConfig()
      .then((c) => {
        if (!cancelled) setConfig(c);
      })
      .catch(() => {
        if (!cancelled) setConfig({ stripeEnabled: false, paypalEnabled: false });
      })
      .finally(() => {
        if (!cancelled) setLoadingConfig(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const startCardPayment = async () => {
    setError(null);
    setStarting(true);
    try {
      const result = checkingCard ? await confirmListingPayment(listingId) : await createListingPaymentIntent(listingId);
      if (result.status === "paid") {
        onDone(result);
      } else if (result.clientSecret) {
        setClientSecret(result.clientSecret);
      } else {
        const pending = ["processing", "requires_capture"].includes(result.status);
        setCheckingCard(pending);
        setError(pending ? "Your card payment is still processing." : "Card payment is incomplete. You can try again.");
      }
    } catch (err) {
      setError(err.message || "Couldn't start card payment — please try again.");
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="pt-16 md:pt-20 min-h-[70vh] flex items-center justify-center px-4 py-14">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="w-14 h-14 mx-auto flex items-center justify-center rounded-full bg-primary-100 text-primary-600 mb-5">
            <i className="ri-vip-crown-line text-2xl" />
          </div>
          <h1 className="font-heading text-2xl md:text-3xl font-light text-foreground-950 mb-2">
            One last step — pay for Classified
          </h1>
          <p className="text-sm text-foreground-600 font-label">
            <span className="font-semibold">{businessName}</span>
            {publishedUpgrade ? " stays live on the Free plan until payment is confirmed." : isPrivateDraft ? " is saved as a private draft." : " has been saved."} Pay $40 per year to activate the Classified plan, including early access to Shop sales and new features.
          </p>
        </div>

        <div className="bg-background-50 border border-background-200/70 rounded-2xl p-6 md:p-8 shadow-sm">
          {loadingConfig && <Spinner />}

          {!loadingConfig && error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-accent-50 border border-accent-200 text-sm text-accent-700">
              {error}
            </div>
          )}

          {!loadingConfig && !clientSecret && (
            <div className="space-y-3">
              {config?.stripeEnabled && (
                <Button
                  variant="primary"
                  className="w-full"
                  onClick={startCardPayment}
                  disabled={starting}
                >
                  {starting ? "Please wait…" : checkingCard ? "Check card payment" : "Pay $40 with card"}
                </Button>
              )}

              {!checkingCard && config?.stripeEnabled && config?.paypalEnabled && (
                <div className="flex items-center gap-3 my-1 text-xs text-foreground-500 font-label">
                  <span className="flex-1 h-px bg-background-200" />
                  or
                  <span className="flex-1 h-px bg-background-200" />
                </div>
              )}

              {!checkingCard && config?.paypalEnabled && (
                <PaypalButton
                  clientId={config.paypalClientId}
                  createOrder={async () => {
                    const result = await createListingPaypalOrder(listingId);
                    return { orderId: listingId, paypalOrderId: result.paypalOrderId };
                  }}
                  captureOrder={(id) => captureListingPaypalOrder(id)}
                  onSuccess={(_listingId, result) => onDone(result)}
                  onError={(message) => setError(message)}
                />
              )}

              {!config?.stripeEnabled && !config?.paypalEnabled && (
                <p className="text-sm text-foreground-500 font-label">
                  Card and PayPal payment aren't set up on this site yet — we'll follow up about
                  billing by email instead.
                </p>
              )}
            </div>
          )}

          {clientSecret && config && (
            <Elements stripe={getStripe(config.stripePublishableKey)} options={{ clientSecret }}>
              <ClassifiedStripeForm listingId={listingId} onSuccess={onDone} />
            </Elements>
          )}
        </div>

        <div className="text-center mt-6">
          <button
            type="button"
            onClick={() => onDone(null)}
            className="text-xs font-label text-foreground-500 hover:text-foreground-800 cursor-pointer"
          >
            I'll pay later
          </button>
        </div>
      </div>
    </div>
  );
}

function ClassifiedStripeForm({ listingId, onSuccess }) {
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
    // confirmListingPayment() asks Stripe directly, server-side, before
    // flipping payment_status to 'paid'.
    try {
      const result = await confirmListingPayment(listingId);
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
        {submitting ? "Processing…" : "Pay $40"}
      </Button>
    </form>
  );
}
