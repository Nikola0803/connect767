import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { rememberUniformReturn, subscribeUniformScope, uniformDraftScope, uniformDraftStorage } from "../lib/uniformDraftStorage";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { showCheckoutReceipt } from "../lib/checkoutReceipt";
import { uniformStudioContent } from "../data/uniformStudioContent";
import { validRosterQuantity as validRosterEntryQuantity, rosterQuantityHint } from "../lib/roster";
import {
  sports,
  templates,
  defaultZoneColors,
  normalizeZoneColors,
  fontOptions,
  fitTypeOptions,
  kitTypeOptions,
  shirtSizeOptions,
  shortSizeOptions,
  kitUnitPrice,
  mixedSleeveSurcharge,
  supporterJerseyLongSleeveCount,
  supporterJerseyTotal,
  kitAddOnBreakdown,
  ADD_ON_PRICES,
  minimumFullKitsFor,
  uniformPricingFor,
  fullKitCount as rosterUnitCount,
  normalizeExtraTeamShirts,
  extraTeamShirtCount,
  sportConfigFor,
  sportModelUrl,
} from "../data/uniforms";
import MobileStudioNavigation from "../components/uniform-studio/MobileStudioNavigation";
import StudioAccountMenu from "../components/uniform-studio/StudioAccountMenu";
import useStudioViewport from "../components/uniform-studio/useStudioViewport";
import useDesignHistory from "../components/uniform-studio/useDesignHistory";
import Header from "../components/Header";
import AIUniformSample from "../components/uniform-studio/AIUniformSample";
import UniformOrderAgreement, { UNIFORM_ORDER_TERMS_VERSION } from "../components/uniform-studio/UniformOrderAgreement";
import PrintableUniformQuote from "../components/uniform-studio/PrintableUniformQuote";
import "../components/uniform-studio/mobileStudio.css";
import ProductionViewport from "../components/uniform-studio/ProductionViewport";
import useGarmentColors from "../components/uniform-studio/useGarmentColors";
import { detectGarmentCapabilities } from "../components/uniform-studio/garmentCapabilities";
import {
  STUDIO_MODES,
  getStudioHeaderCapabilities,
  isAIPreviewMode,
} from "../components/uniform-studio/studioModes";
import {
  formatProductionText,
  mapProductionElementToGarment,
  normalizeStoredProductionLayer,
  productionTextLayout,
} from "../components/uniform-studio/productionPlacement";
import {
  OptionsPanel,
  UniformSetupPanel,
  BackgroundRemovalPanel,
  AIArtworkPanel,
  StudioBackgroundPanel,
} from "../components/uniform-studio/StudioPanels";
import { cloneZoneModel, SOCCER_ZONE_MODEL } from "../components/uniform-studio/uniformZoneModel";
import {
  DEFAULT_STUDIO_BACKGROUND,
  normalizeStudioBackground,
} from "../components/uniform-studio/studioBackgrounds";
import {
  AI_PREVIEW_BACKGROUND_FALLBACK,
  sampleImageEdgeColor,
} from "../components/uniform-studio/aiPreviewBackground";
import { skinDataUri } from "../data/skins";
import Button from "../components/ui/Button";
import {
  isRestrictedSoccerSockPlacement,
  removeRestrictedSoccerSockLayers,
} from "../components/uniform-studio/sockRestrictions";
import { Input, RequiredIndicator, Select, Textarea } from "../components/ui/FormField";
import DemoModeNotice from "../components/DemoModeNotice";
import PaypalButton from "../components/PaypalButton";
import { UsShippingStatus, UsShippingStreet, useUsShippingAddress } from "../components/UsShippingAddress";
import { isLiveApi } from "../lib/config";
import { UNIFORM_SHIPPING_COUNTRIES, uniformShippingRate } from "../lib/uniformShipping";
import { formatUsd, getCurrencyDisclosure } from "../lib/currency";
import { uniformAddressRegions, validateUniformShippingAddress } from "../lib/uniformAddress";
import { loadProtectedDesignPreview } from "../lib/designSecurity";
import { authRedirectHref, returnPathFor } from "../lib/authReturnPath";
import { getStoredToken } from "../lib/apiClient";
import { useAuth } from "../hooks/useAuth";
import {
  createUniformOrderDesign,
  designOrderUnitCount,
  loadUniformOrderDesigns,
  persistUniformOrderDesigns,
  removeUniformOrderDesign,
  upsertUniformOrderDesign,
} from "../lib/uniformOrderDraft";
import {
  captureUniformPaypalOrder,
  createUniformPaymentIntent,
  createUniformLocalDominicaOrder,
  createUniformPaypalOrder,
  getCheckoutConfig,
  emailUniformQuoteCopy,
  quoteUniformCheckout,
  submitUniformQuote,
} from "../data/repository";

const loadUniformStripePayment = () => import("../components/uniform-studio/UniformStripePayment");
const UniformStripePayment = lazy(loadUniformStripePayment);

const shippingPriceFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

const emptyUniformShipping = {
  firstName: "", lastName: "", company: "", address1: "", address2: "",
  city: "", state: "", postcode: "", country: "DM", email: "", phone: "",
  fulfillmentMethod: "shipping",
};

const promptStorageKeys = (sportSlug) => {
  const label = sports.find((item) => item.slug === sportSlug)?.label || sportSlug || "uniform";
  return {
    current: `connect767-ai-prompt-history:${label}`,
    archive: `connect767-ai-prompt-archive:${label}`,
  };
};

const readDesignPromptHistory = (storage, sportSlug) => {
  try {
    const keys = promptStorageKeys(sportSlug);
    const current = JSON.parse(storage.getItem(keys.current) || "[]");
    const archive = JSON.parse(storage.getItem(keys.archive) || "[]");
    return [...(Array.isArray(current) ? current : []), ...(Array.isArray(archive) ? archive : [])].slice(0, 100);
  } catch {
    return [];
  }
};

const restoreDesignPromptHistory = (storage, sportSlug, entries = []) => {
  try {
    const keys = promptStorageKeys(sportSlug);
    const history = Array.isArray(entries) ? entries : [];
    if (history.length) {
      storage.setItem(keys.current, JSON.stringify(history.slice(0, 30)));
      storage.setItem(keys.archive, JSON.stringify(history.slice(30, 100)));
    } else {
      storage.removeItem(keys.current);
      storage.removeItem(keys.archive);
    }
  } catch { /* Prompt history remains attached to the saved order item. */ }
};

const tools = [
  {
    key: "category",
    label: "Category",
    icon: "ri-apps-2-line",
    hint: "Choose the sport or garment category for this design.",
  },
  {
    key: "design",
    label: "Uniform setup",
    icon: "ri-palette-line",
    hint: "Choose your fit and uniform options.",
  },
  {
    key: "zones",
    label: "Zones",
    icon: "ri-node-tree",
    hint: "Verify every traced garment region, edit its appearance, and manually correct Bézier boundaries.",
  },
  {
    key: "text",
    label: "Text",
    icon: "ri-font-size",
    hint: "Add player names, numbers or a club motto. Click Add text, then click the design where you want it.",
  },
  {
    key: "ai",
    label: "Designer",
    icon: "ri-sparkling-2-fill",
    hint: "Describe the complete kit and apply an editable AI design plan, or generate transparent artwork for placement.",
  },
  {
    key: "logo",
    label: "Logo",
    icon: "ri-image-add-line",
    hint: "Upload a crest or sponsor mark, then click the design where it goes. Transparent PNG or SVG prints cleanest.",
  },
  {
    key: "remove-bg",
    label: "Remove BG",
    icon: "ri-eraser-line",
    hint: "Remove the background from a regular photo or logo, then place the transparent result on the uniform.",
  },
  {
    key: "skins",
    label: "Patterns",
    icon: "ri-shapes-line",
    hint: "Patterns, flags and shapes — or upload your own. Pick one, then click the design to place it.",
  },
  {
    key: "layers",
    label: "Layers",
    icon: "ri-stack-line",
    hint: "Everything you've added across Front, Side and Back. Reorder, select or delete items here.",
  },
  {
    key: "roster",
    label: "Roster",
    icon: "ri-team-line",
    hint: "One row per player with sizes and numbers. The quote total updates as you add people.",
  },
  {
    key: "review",
    label: "Review",
    icon: "ri-shopping-bag-3-line",
    hint: "Review the complete kit, roster and estimated total before submitting the team order request.",
  },
];

const studioWorkflow = [
  {
    key: "design",
    label: "Design",
    description: "Category, fit and AI design",
    icon: "ri-pencil-ruler-2-line",
    step: 1,
    defaultTool: "ai",
    tools: ["ai", "design", "zones", "text", "logo", "remove-bg", "skins", "layers"],
  },
  {
    key: "roster",
    label: "Team roster",
    description: "Names, numbers & sizes",
    icon: "ri-team-line",
    step: 2,
    defaultTool: "roster",
    tools: ["roster"],
  },
  {
    key: "review",
    label: "Review & quote",
    description: "Confirm and submit",
    icon: "ri-shopping-bag-3-line",
    step: 3,
    defaultTool: "review",
    tools: ["review"],
  },
];

const newRosterEntry = () => ({
  name: "",
  number: "",
  shirtSize: "M",
  shortSize: "M",
  sleevePreference: "Short",
  quantity: 1,
  notes: "",
});

function focusStudioRosterControl(field) {
  const control = document.querySelector(`[data-studio-roster-control="${field}"]`);
  control?.focus({ preventScroll: true });
  control?.scrollIntoView?.({ block: "center" });
}

const newSupporterJersey = () => ({ size: "M", sleeve: "Short", quantity: 1 });
const legacySupporterSizeMap = { YS: "S", YM: "M", YL: "L", AS: "S", AM: "M", AL: "L", AXL: "XL", A2XL: "2XL" };
const normalizeSupporterJerseys = (rows = []) => rows.map((row) => ({
  size: shirtSizeOptions.includes(row?.size) ? row.size : (legacySupporterSizeMap[row?.size] || "M"),
  sleeve: row?.sleeve === "Long" ? "Long" : "Short",
  quantity: Math.max(1, Math.min(99, Number.parseInt(row?.quantity, 10) || 1)),
}));
const supporterJerseyCount = (rows = []) => rows.reduce(
  (total, row) => total + Math.max(0, Math.min(99, Number.parseInt(row.quantity, 10) || 0)),
  0,
);

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"' && quoted && text[i + 1] === '"') {
      cell += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error("A CSV field is missing its closing quote.");
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

let layerIdCounter = 0;
const nextLayerId = () => `layer-${Date.now()}-${layerIdCounter++}`;

const productionLayersFromPlan = (plan, { preview = false, sport = "soccer" } = {}) =>
  (Array.isArray(plan?.productionElements) ? plan.productionElements : [])
    .map((element, index) => {
      const placement = mapProductionElementToGarment(element, sport);
      const common = {
        id: preview ? `ai-production-preview-${index}` : nextLayerId(),
        source: "ai-uniform-element",
        placementSpace: "garment-v3",
        name: element.name || `${plan?.name || "AI uniform"} ${element.kind}`,
        view: placement.view,
        x: placement.x,
        y: placement.y,
        size: placement.size,
        rotation: Number(element.rotation) || 0,
      };
      if (element.kind === "artwork") {
        return element.src ? { ...common, type: "logo", src: element.src } : null;
      }
      return {
        ...common,
        type: "text",
        textLayout: productionTextLayout(element),
        text: formatProductionText(element.content || "TEAM", productionTextLayout(element)),
        color: element.color || "#FFFFFF",
        fontFamily: "'Oswald', sans-serif",
      };
    })
    .filter(Boolean);
const patternViewsFromPlan = (patternView) => {
  if (patternView === "all") return ["front", "side", "back"];
  if (patternView === "both") return ["front", "back"];
  return [["front", "side", "back"].includes(patternView) ? patternView : "front"];
};

const categoryDetails = {
  soccer: { title: "Soccer", description: "Complete match kits with shirts, shorts and solid-colour socks." },
  basketball: { title: "Basketball", description: "Modern jerseys and shorts for teams, clubs and leagues." },
  netball: { title: "Netball", description: "Court-ready dresses and coordinated team uniforms." },
  cricket: { title: "Cricket", description: "Match shirts, trousers and complete cricket teamwear." },
  goalkeeper: { title: "Goalkeeper", description: "Dedicated keeper kits with long- and short-sleeve options." },
  other: { title: "Other Apparel", description: "Polos, training wear, club clothing and any custom garment idea." },
};

const primaryTemplateForSport = (sportSlug) => templates.find(
  (candidate) => candidate.sportSlug === sportSlug && candidate.slug !== "blank-canvas",
) || templates.find((candidate) => candidate.slug === "blank-canvas");

export default function UniformStudioPage() {
  const scope = useSyncExternalStore(subscribeUniformScope, uniformDraftScope, () => "");
  // Never re-use form, order, artwork or preview state after the account changes.
  return <UniformWorkspace key={scope} scope={scope} />;
}

function UniformWorkspace({ scope }) {
  const storage = useMemo(() => uniformDraftStorage(scope), [scope]);
  const AI_TRANSFER_KEY = "connect767-ai-design-transfer:" + scope;
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const initialSport = searchParams.get("sport") || "soccer";
  const scratch = searchParams.get("mode") === "scratch";
  const requestedTemplateSlug = searchParams.get("template");
  const requestedWorkflowStep = searchParams.get("step") || "design";
  const initialWorkflowStep = ["options", "category", "ai"].includes(requestedWorkflowStep) ? "design" : requestedWorkflowStep;

  const [activeSport, setActiveSport] = useState(
    sports.some((s) => s.slug === initialSport) ? initialSport : "soccer"
  );
  const [selectedTemplate, setSelectedTemplate] = useState(requestedTemplateSlug || (scratch ? "blank-canvas" : null));
  const reviewReturnPath = returnPathFor(location, {
    sport: activeSport,
    template: selectedTemplate || "",
    step: "review",
  });

  // ---------- Design state ----------
  const [fitType, setFitType] = useState("");
  const hasSelectedFit = fitTypeOptions.includes(fitType);
  const [categoryConfirmed, setCategoryConfirmed] = useState(() => searchParams.has("sport"));
  const [collar, setCollar] = useState("Crew");
  const [sleeve, setSleeve] = useState("Short");
  const [colors, setColors] = useState(defaultZoneColors);
  const [studioBackground, setStudioBackground] = useState(() => {
    try { return normalizeStudioBackground(window.localStorage.getItem("c767:studio:background")); }
    catch { return DEFAULT_STUDIO_BACKGROUND; }
  });
  useEffect(() => {
    try { window.localStorage.setItem("c767:studio:background", normalizeStudioBackground(studioBackground)); }
    catch { /* Keep the selected background in memory when storage is unavailable. */ }
  }, [studioBackground]);
  const [view, setView] = useState("front");
  const { shellRef, compact, keyboardOpen } = useStudioViewport();
  const [mobilePanel, setMobilePanel] = useState("");
  useEffect(() => {
    if (!mobilePanel && document.activeElement?.closest?.(".studio-fields-panel, .studio-order-setup")) document.activeElement.blur?.();
  }, [mobilePanel]);
  useEffect(() => {
    const escape = (event) => { if (event.key === "Escape") { setMobilePanel(""); } };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);
  const [layers, setLayers] = useState([]);
  const [selectedLayerId, setSelectedLayerId] = useState(null);
  const [selectedTool, setActiveTool] = useState(
    studioWorkflow.find((step) => step.key === initialWorkflowStep)?.defaultTool
      || (tools.some((tool) => tool.key === initialWorkflowStep) ? initialWorkflowStep : "ai")
  );
  const [zoom, setZoom] = useState(1);
  const [productionPanMode, setProductionPanMode] = useState(false);
  const productionViewportRef = useRef(null);
  const [aiConceptPan, setAiConceptPan] = useState({ x: 0, y: 0 });
  const aiConceptDragRef = useRef(null);
  const aiPointersRef = useRef(new Map());
  const aiPinchRef = useRef(null);
  const [hoverZone, setHoverZone] = useState(null);
  const [zoneModel, setZoneModel] = useState(() => cloneZoneModel());
  const [zoneStyles, setZoneStyles] = useState({ front: {}, back: {} });
  const [selectedZoneId, setSelectedZoneId] = useState("front-body");
  const [showZoneOutlines, setShowZoneOutlines] = useState(false);
  const [correctionMode, setCorrectionMode] = useState(false);
  const [zoneHistory, setZoneHistory] = useState([]);
  const [stageMode, setStageMode] = useState("edit");

  // When set, the next click on the garment creates this item AT the click
  // point instead of dropping it on the chest and making the user drag it
  // into place. Cleared as soon as it lands, or if they change tool.
  const [pendingLayer, setPendingLayer] = useState(null);

  // Two-colour kit shortcut. The active sports templates are built from real
  // garment zones, so the second colour maps to the shorts/trousers zone at
  // the physical waist seam instead of drawing an arbitrary shader line.
  const [twoTone, setTwoTone] = useState({
    enabled: false,
    colorB: "#1b1a16",
    splitAt: 0.5,
    softness: 0.005,
  });

  // 3D placements, keyed by layer id: { position, orientation, scale, roll }.
  // Held separately from `layers` rather than merged into it because the 2D
  // editor's x/y percentages and a world-space decal transform describe
  // different things — a layer can legitimately have both, and writing the
  // 3D transform into the layer would invalidate the flat editor's geometry.
  const [placements3d, setPlacements3d] = useState({});
  const [aiUniformPlan, setAiUniformPlan] = useState(null);
  const [aiWorkspaceConcept, setAiWorkspaceConcept] = useState(null);
  const [aiVersions, setAiVersions] = useState([]);
  const [aiComparisonPlan, setAiComparisonPlan] = useState(null);
  const [hasUploadedReference, setHasUploadedReference] = useState(false);
  const [aiDesignApplied, setAiDesignApplied] = useState(false);
  const [aiDesignerMode, setAiDesignerMode] = useState("uniform");
  const [aiCanvasMode, setAiCanvasMode] = useState("concept");
  const [studioMode, setStudioMode] = useState(STUDIO_MODES.AI_OUTPUT);

  const [conversionError, setConversionError] = useState("");
  const aiConceptViewportRef = useRef(null);
  const [studioSettingsOpen, setStudioSettingsOpen] = useState(false);
  const [aiConceptBackground, setAiConceptBackground] = useState(AI_PREVIEW_BACKGROUND_FALLBACK);
  const [previewImageFailed, setPreviewImageFailed] = useState(false);
  const [previewImageAttempt, setPreviewImageAttempt] = useState(0);
  const [aiComparisonBackgrounds, setAiComparisonBackgrounds] = useState({
    previous: AI_PREVIEW_BACKGROUND_FALLBACK,
    current: AI_PREVIEW_BACKGROUND_FALLBACK,
  });
  // Shown when leaving the studio with unsaved work — see confirmExit below.
  const [exitPrompt, setExitPrompt] = useState(false);

  useEffect(() => {
    if (!studioSettingsOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setStudioSettingsOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [studioSettingsOpen]);

  useEffect(() => {
    setPreviewImageFailed(false);
    setAiConceptBackground(AI_PREVIEW_BACKGROUND_FALLBACK);
    setAiComparisonBackgrounds({
      previous: AI_PREVIEW_BACKGROUND_FALLBACK,
      current: AI_PREVIEW_BACKGROUND_FALLBACK,
    });
  }, [aiWorkspaceConcept?.src, aiComparisonPlan?.conceptImage?.src]);
  const placeLayer3d = (layerId, placement) =>
    setPlacements3d((prev) => ({ ...prev, [layerId]: placement }));

  const resetAIConceptView = () => {
    setZoom(1);
    setAiConceptPan({ x: 0, y: 0 });
    aiConceptDragRef.current = null;
    aiPointersRef.current.clear();
    aiPinchRef.current = null;
  };

  const switchAICanvasMode = (mode) => {
    if (mode !== "concept") return;
    productionViewportRef.current?.reset();
    setProductionPanMode(false);
    setAiCanvasMode(mode);
    if (mode === "concept") setStudioMode(STUDIO_MODES.AI_OUTPUT);
    setStageMode("edit");
    // Each surface opens fitted; the production viewport clips its own
    // transforms so the garment cannot cover the fixed workspace controls.
    setZoom(1);
    setAiConceptPan({ x: 0, y: 0 });
    aiConceptDragRef.current = null;
  };

  const setClampedZoom = (nextZoom) => {
    const maximum = stageMode === "edit" ? 4 : 1.4;
    setZoom((current) => {
      const value = typeof nextZoom === "function" ? nextZoom(current) : nextZoom;
      return Math.max(stageMode === "edit" ? 0.5 : 0.7, Math.min(maximum, +value.toFixed(2)));
    });
  };


  // A deleted layer must not leave an orphaned decal behind.
  useEffect(() => {
    setPlacements3d((prev) => {
      const live = new Set(layers.map((l) => l.id));
      const next = {};
      let changed = false;
      for (const [id, p] of Object.entries(prev)) {
        if (live.has(id)) next[id] = p;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [layers]);
  const jerseyPlacements = useMemo(() => [{ key: "front", label: "Front" }, { key: "back", label: "Back" }], []);
  // Was hardcoded to slug "jersey", so every sport — soccer, basketball,
  // netball, cricket — rendered the same GLB. Keyed off the active sport
  // now, so switching the sport tab actually switches the garment.
  const studioProductType = useMemo(
    () => ({
      slug: activeSport,
      modelUrl: sportModelUrl(activeSport),
      uniformKit: true,
      placements: jerseyPlacements,
    }),
    [activeSport, jerseyPlacements]
  );

  // ---------- Priced options (spec §4.4/§4.5) ----------
  const [kitType, setKitType] = useState(kitTypeOptions[0]);
  const [extraTeamShirts, setExtraTeamShirts] = useState([]);
  const [logoApplication, setLogoApplication] = useState("Sublimated");
  const [insideCollarMessage, setInsideCollarMessage] = useState(false);
  const [insideCollarText, setInsideCollarText] = useState("");
  const [insideCollarAttachment, setInsideCollarAttachment] = useState(null);
  const [designValidationAttempted, setDesignValidationAttempted] = useState(false);
  const [rosterValidationAttempted, setRosterValidationAttempted] = useState(false);
  const insideCollarRequirementMet = !insideCollarMessage || Boolean(
    insideCollarText.trim() || insideCollarAttachment?.src,
  );
  const canContinueDesign = categoryConfirmed && hasSelectedFit && insideCollarRequirementMet;
  const designContinueTitle = !categoryConfirmed
    ? "Select a uniform category before continuing"
    : !hasSelectedFit
    ? "Select Men, Women or Youth in Design before continuing"
    : !insideCollarRequirementMet
      ? "Enter an inside-collar message or attach a logo/artwork file before continuing"
      : undefined;
  const [fanJerseyAdded, setFanJerseyAdded] = useState(false);
  const [supporterJerseys, setSupporterJerseys] = useState([newSupporterJersey()]);

  const unitPrice = useMemo(
    () => kitUnitPrice({ sport: activeSport, sleeve, collar, insideCollarMessage, logoApplication }),
    [activeSport, sleeve, collar, insideCollarMessage, logoApplication]
  );

  // ---------- Roster state ----------
  const [rosterEntry, setRosterEntry] = useState(newRosterEntry);
  const [roster, setRoster] = useState([]);
  const [sockQuantityOverride, setSockQuantityOverride] = useState(null);
  // Who to send the quote back to. The submission previously carried none of
  // this — the shop received a design and a roster with no way to reply, and
  // the notification email literally said the order came from "Guest".
  const [contact, setContact] = useState({ name: "", email: "", phone: "", club: "", notes: "" });
  const [shipping, setShipping] = useState(emptyUniformShipping);
  const [submitted, setSubmitted] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState("");
  const [submittingQuote, setSubmittingQuote] = useState(false);
  const [quoteError, setQuoteError] = useState(null);
  const [previewImg, setPreviewImg] = useState(null);
  const [placementError, setPlacementError] = useState("");
  const [draftSaveStatus, setDraftSaveStatus] = useState("idle");
  const [designSecurityContext, setDesignSecurityContext] = useState(null);
  const [aiPanelToolbarTarget, setAiPanelToolbarTarget] = useState(null);
  const [captureShieldActive, setCaptureShieldActive] = useState(false);
  const captureShieldTimerRef = useRef(null);

  useEffect(() => {
    if (!aiWorkspaceConcept?.src) {
      setCaptureShieldActive(false);
      return undefined;
    }

    const showCaptureShield = (autoHide = false) => {
      window.clearTimeout(captureShieldTimerRef.current);
      setCaptureShieldActive(true);
      if (autoHide) {
        captureShieldTimerRef.current = window.setTimeout(() => setCaptureShieldActive(false), 1800);
      }
    };
    const hideCaptureShield = () => {
      window.clearTimeout(captureShieldTimerRef.current);
      captureShieldTimerRef.current = window.setTimeout(() => setCaptureShieldActive(false), 250);
    };
    const handleKeyDown = (event) => {
      const key = String(event.key || "").toLowerCase();
      const captureShortcut = event.key === "PrintScreen"
        || ((event.metaKey || event.ctrlKey) && event.shiftKey && ["s", "3", "4", "5"].includes(key));
      const printShortcut = (event.metaKey || event.ctrlKey) && key === "p";
      if (!captureShortcut && !printShortcut) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      showCaptureShield(true);
    };
    const handleVisibility = () => {
      if (document.hidden) showCaptureShield();
      else hideCaptureShield();
    };
    const handleWindowBlur = () => showCaptureShield();
    const handleBeforePrint = () => showCaptureShield();
    const blockProtectedAction = (event) => {
      if (!event.target?.closest?.('[data-protected-design-preview="true"]')) return;
      event.preventDefault();
    };

    document.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("contextmenu", blockProtectedAction, true);
    document.addEventListener("copy", blockProtectedAction, true);
    document.addEventListener("cut", blockProtectedAction, true);
    document.addEventListener("dragstart", blockProtectedAction, true);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("focus", hideCaptureShield);
    window.addEventListener("beforeprint", handleBeforePrint);
    window.addEventListener("afterprint", hideCaptureShield);
    return () => {
      window.clearTimeout(captureShieldTimerRef.current);
      document.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("visibilitychange", handleVisibility);
      document.removeEventListener("contextmenu", blockProtectedAction, true);
      document.removeEventListener("copy", blockProtectedAction, true);
      document.removeEventListener("cut", blockProtectedAction, true);
      document.removeEventListener("dragstart", blockProtectedAction, true);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("focus", hideCaptureShield);
      window.removeEventListener("beforeprint", handleBeforePrint);
      window.removeEventListener("afterprint", hideCaptureShield);
    };
  }, [aiWorkspaceConcept?.src]);

  useEffect(() => {
    const concept = aiWorkspaceConcept;
    if (!designSecurityContext?.authenticated || !concept?.projectFileId || concept.backgroundBranding !== "connect767-embossed-v1") return;
    let active = true;
    loadProtectedDesignPreview(concept.projectFileId).then((preview) => {
      if (!active || !preview?.b64 || preview.watermarked !== true) return;
      const clean = { ...concept, src: `data:${preview.mimeType || "image/png"};base64,${preview.b64}`, backgroundBranding: "connect767-generated-background-v1", watermarked: true, previewOnly: true };
      setAiWorkspaceConcept((current) => current?.src === concept.src ? clean : current);
      setAiUniformPlan((current) => current?.conceptImage?.src === concept.src ? { ...current, conceptImage: clean } : current);
    }).catch(() => { /* Keep the saved preview when recovery is unavailable. */ });
    return () => { active = false; };
  }, [aiWorkspaceConcept, designSecurityContext?.authenticated]);
  const [orderDesigns, setOrderDesigns] = useState(() => loadUniformOrderDesigns(storage));
  const [editingOrderDesignId, setEditingOrderDesignId] = useState("");
  const [designPromptSessionKey, setDesignPromptSessionKey] = useState("initial-design");

  useEffect(() => {
    persistUniformOrderDesigns(orderDesigns, storage);
  }, [orderDesigns, storage]);

  // Local screenshot fixture only; Vite removes this branch from production.
  useEffect(() => {
    if (!import.meta.env.DEV || !["checkout", "roster", "long-sleeve"].includes(searchParams.get("preview"))) return;
    setFitType("Men");
    if (searchParams.get("preview") === "long-sleeve") {
      setSleeve("Long");
      setColors((current) => ({
        ...current,
        body: "#03cfc9",
        sleeve: "#f5f2eb",
        collar: "#03cfc9",
        shorts: "#03cfc9",
        socks: "#f5f2eb",
        shirtStrip: "#03cfc9",
        sleeveStrip: "#dedbd3",
        shortsStrip: "#dedbd3",
      }));
      setActiveTool("design");
      return;
    }
    setRoster([
      { ...newRosterEntry(), id: "preview-1", name: "A. Miller", number: "10", shirtSize: "L", shortSize: "M", quantity: 4 },
      { ...newRosterEntry(), id: "preview-2", name: "J. Carter", number: "7", shirtSize: "M", shortSize: "M", quantity: 4 },
      { ...newRosterEntry(), id: "preview-3", name: "D. Rivera", number: "23", shirtSize: "XL", shortSize: "L", quantity: 4 },
    ]);
    if (searchParams.get("preview") === "roster") {
      setSleeve("Mixed");
      setActiveTool("roster");
      return;
    }
    setContact({ name: "Riverside FC", email: "orders@example.com", phone: "(767) 555-0100", club: "Riverside FC", notes: "" });
    setShipping({ firstName: "Avery", lastName: "Miller", company: "Riverside FC", address1: "10 Stadium Road", address2: "", city: "Roseau", state: "Saint George", postcode: "00109", country: "DM", email: "orders@example.com", phone: "(767) 555-0100" });
    setFanJerseyAdded(true);
    setSupporterJerseys([{ size: "M", sleeve: "Long", quantity: 2 }, { size: "L", sleeve: "Short", quantity: 1 }]);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const template = templates.find((t) => t.slug === selectedTemplate);
  const selectedLayer = layers.find((l) => l.id === selectedLayerId) || null;
  const sportConfig = sportConfigFor(activeSport);
  useEffect(() => {
    if (activeSport !== "basketball") return;
    if (collar === "Polo") setCollar("V-Neck");
    if (sleeve !== "Sleeveless") setSleeve("Sleeveless");
  }, [activeSport, collar, sleeve]);
  const minimumKits = minimumFullKitsFor(activeSport);
  const fullKitUnitCount = rosterUnitCount(roster);
  const validRows = roster.every(row => validRosterEntryQuantity(row.quantity)
    && shirtSizeOptions.includes(row.shirtSize) && shortSizeOptions.includes(row.shortSize) && row.name?.trim());
  const minimumKitsMet = validRows && fullKitUnitCount >= minimumKits;
  const requiredSocksQuantity = sportConfig.hasSocks ? Math.max(minimumKits, fullKitUnitCount) : 0;
  const socksQuantity = sockQuantityOverride ?? requiredSocksQuantity;
  const socksQuantityValid = !sportConfig.hasSocks || socksQuantity === requiredSocksQuantity;
  const rosterReadyForReview = minimumKitsMet && socksQuantityValid;
  const hasRosterDraft = Object.entries(newRosterEntry())
    .some(([field, defaultValue]) => String(rosterEntry[field]).trim() !== String(defaultValue));
  // Customer-facing studio is AI-only, including legacy saved projects.
  const manualEditingAllowed = false;
  const strictAIPreview = isAIPreviewMode(studioMode);
  // Saved links and artwork selection cannot unlock a manual editing surface.
  const garmentCapabilities = useMemo(() => detectGarmentCapabilities({
    sport: activeSport,
    view,
    canvasMode: aiCanvasMode,
    hasConceptImage: Boolean(aiWorkspaceConcept?.src || hasUploadedReference),
    zoneModel,
    layerCount: layers.length,
  }), [activeSport, view, aiCanvasMode, aiWorkspaceConcept?.src, hasUploadedReference, zoneModel, layers.length]);
  // Gate every entry path, including saved links and artwork selection.
  const selectedWorkflowStep = studioWorkflow.find((step) => step.tools.includes(selectedTool));
  const gatedTool = strictAIPreview && selectedWorkflowStep?.key === "design" && !["ai", "remove-bg"].includes(selectedTool)
    ? "ai"
    : !canContinueDesign && selectedWorkflowStep?.step > 1 ? "ai" : selectedTool;
  const requestedWorkflowIndex = Math.max(
    0,
    studioWorkflow.findIndex((step) => step.tools.includes(gatedTool))
  );
  const requestedCapabilityWorkflow = studioWorkflow[requestedWorkflowIndex];
  const activeTool = requestedCapabilityWorkflow.tools.includes(gatedTool)
    ? gatedTool
    : requestedCapabilityWorkflow.defaultTool;
  const workflowIndex = Math.max(
    0,
    studioWorkflow.findIndex((step) => step.tools.includes(activeTool))
  );
  const workflowStep = studioWorkflow[workflowIndex];
  const visibleTools = tools.filter((tool) => workflowStep.tools.includes(tool.key));
  const activeToolConfig = tools.find((tool) => tool.key === activeTool) || visibleTools[0];

  useEffect(() => {
    if (activeTool !== gatedTool) setActiveTool(activeTool);
  }, [activeTool, gatedTool]);

  useEffect(() => {
    if (searchParams.get("aiDesign") !== "1") return;
    try {
      const raw = window.sessionStorage.getItem(AI_TRANSFER_KEY);
      const transfer = raw ? JSON.parse(raw) : null;
      if (!transfer?.src?.startsWith("data:image/")) return;
      const id = nextLayerId();
      setLayers((current) => [
        ...current,
        { id, type: "logo", view: "front", x: 50, y: 42, size: 28, rotation: 0, src: transfer.src, name: transfer.name || "AI artwork" },
      ]);
      setSelectedLayerId(id);
      setActiveTool("ai");
      window.sessionStorage.removeItem(AI_TRANSFER_KEY);
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.delete("aiDesign");
        return next;
      }, { replace: true });
    } catch {
      window.sessionStorage.removeItem(AI_TRANSFER_KEY);
    }
  }, [AI_TRANSFER_KEY, searchParams, setSearchParams]);

  const openWorkflowStep = (index) => {
    const nextStep = studioWorkflow[Math.max(0, Math.min(studioWorkflow.length - 1, index))];
    if (nextStep.key !== "design" && !canContinueDesign) return;
    if (nextStep.key === "review" && (!rosterReadyForReview || hasRosterDraft)) {
      if (workflowStep.key === "roster") {
        setRosterValidationAttempted(true);
        if (minimumKitsMet && !hasRosterDraft) {
          focusStudioRosterControl("socks");
        } else if (!rosterEntry.name.trim()) {
          focusStudioRosterControl("name");
        } else if (!validRosterEntryQuantity(rosterEntry.quantity)) {
          focusStudioRosterControl("quantity");
        } else {
          focusStudioRosterControl("add");
        }
      }
      return;
    }
    setPendingLayer(null);
    setSelectedLayerId(null);
    setActiveTool(nextStep.defaultTool);
    setMobilePanel("");

  };

  const openAIDesigner = () => {
    setMobilePanel("ai");
    setPendingLayer(null);
    setSelectedLayerId(null);
    setStageMode("edit");
    setActiveTool("ai");
  };

  const continueWorkflow = () => {
    if (workflowIndex === studioWorkflow.length - 1) return;
    if (workflowStep.key === "design" && !canContinueDesign) {
      setDesignValidationAttempted(true);
      setMobilePanel("setup");
      const target = document.getElementById(
        !categoryConfirmed
          ? "category-selection-required"
          : hasSelectedFit
            ? "inside-collar-content-warning"
            : "fit-selection-required",
      );
      target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      target?.querySelector?.("button, input, select")?.focus();
      return;
    }
    openWorkflowStep(workflowIndex + 1);
  };

  const backWorkflow = () => {
    if (workflowIndex === 0) {
      handleExit();
      return;
    }
    openWorkflowStep(workflowIndex - 1);
  };

  /**
   * Designs survive leaving the studio.
   *
   * Everything lived in component state, so closing the tab, hitting Back, or
   * switching template threw the whole design away with no warning — an hour
   * of work gone to a misclick. Persisted per sport+template so switching
   * between two kits doesn't have them overwrite each other.
   */
  const storageKey = selectedTemplate ? `c767:studio:${activeSport}:${selectedTemplate}` : null;
  const [hydratedStorageKey, setHydratedStorageKey] = useState(null);

  const moveZonePoint = (side, zoneId, commandIndex, pointType, point) => {
    if (!manualEditingAllowed) return;
    setZoneModel((current) => {
      setZoneHistory((history) => [...history.slice(-39), current]);
      const next = cloneZoneModel(current);
      const zone = next[side]?.find((item) => item.id === zoneId);
      const command = zone?.commands?.[commandIndex];
      if (!command) return current;
      if (pointType === "anchor") {
        command.x = point.x;
        command.y = point.y;
      } else if (pointType === "c1" && command.type === "C") {
        command.c1x = point.x;
        command.c1y = point.y;
      } else if (pointType === "c2" && command.type === "C") {
        command.c2x = point.x;
        command.c2y = point.y;
      }
      return next;
    });
  };

  const updateZoneStyle = (side, zoneId, patch) => {
    if (!manualEditingAllowed) return;
    setZoneStyles((current) => ({
      ...current,
      [side]: { ...current[side], [zoneId]: { ...(current[side]?.[zoneId] || {}), ...patch } },
    }));
  };

  const resetZone = (side, zoneId) => {
    if (!manualEditingAllowed) return;
    const original = SOCCER_ZONE_MODEL[side].find((item) => item.id === zoneId);
    if (!original) return;
    setZoneHistory((history) => [...history.slice(-39), zoneModel]);
    setZoneModel((current) => ({
      ...current,
      [side]: current[side].map((item) => item.id === zoneId
        ? { ...original, commands: original.commands.map((command) => ({ ...command })) }
        : item),
    }));
    setZoneStyles((current) => ({ ...current, [side]: { ...current[side], [zoneId]: undefined } }));
  };

  const resetAllZones = () => {
    if (!manualEditingAllowed) return;
    setZoneHistory((history) => [...history.slice(-39), zoneModel]);
    setZoneModel(cloneZoneModel());
    setZoneStyles({ front: {}, back: {} });
  };

  const undoZoneCorrection = () => setZoneHistory((history) => {
    if (!history.length) return history;
    setZoneModel(history[history.length - 1]);
    return history.slice(0, -1);
  });

  useEffect(() => {
    if (!storageKey || hydratedStorageKey !== storageKey) return;
    try {
      storage.setItem(
        storageKey,
        JSON.stringify({
          layers,
          placements3d,
          colors,
          studioBackground,
          collar,
          sleeve,
          zoneModel,
          zoneStyles,
          twoTone,
          fitType,
          fitTypeConfirmed: hasSelectedFit,
          categoryConfirmed,
          kitType,
          extraTeamShirts,
          logoApplication,
          insideCollarMessage,
          insideCollarText,
          insideCollarAttachment,
          fanJerseyAdded,
          supporterJerseys,
          roster,
          socksQuantity,
          aiUniformPlan: aiUniformPlan ? { ...aiUniformPlan, conceptImage: undefined } : null,
          aiWorkspaceConcept,
          aiDesignApplied,
          savedAt: Date.now(),
        }),
      );
      storage.setItem("delivery:" + storageKey, JSON.stringify({ contact, shipping }));
      setDraftSaveStatus("saved");
    } catch {
      setDraftSaveStatus("error");
      // Keep work in memory if device storage cannot accept the draft.
    }
  }, [storage, storageKey, hydratedStorageKey, layers, placements3d, colors, studioBackground, collar, sleeve, zoneModel, zoneStyles, twoTone,
    fitType, hasSelectedFit, categoryConfirmed, kitType, extraTeamShirts, logoApplication, insideCollarMessage, insideCollarText, insideCollarAttachment, fanJerseyAdded, supporterJerseys, roster, socksQuantity, contact, shipping,
    aiUniformPlan, aiWorkspaceConcept, aiDesignApplied]);

  const restoreSaved = (key, savedSport = activeSport) => {
    try {
      const raw = storage.getItem(key);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (!saved?.layers?.length && !Object.keys(saved?.placements3d || {}).length && !saved?.zoneModel && !saved?.aiWorkspaceConcept?.src) return false;
      const normalizedLayers = (saved.layers || []).map((layer) => normalizeStoredProductionLayer(layer, savedSport));
      setLayers(removeRestrictedSoccerSockLayers(normalizedLayers, savedSport));
      setPlacements3d(saved.placements3d || {});
      if (saved.colors) setColors(normalizeZoneColors(saved.colors));
      if (saved.collar) setCollar(saved.collar);
      if (saved.sleeve) setSleeve(saved.sleeve);
      if (saved.zoneModel?.front && saved.zoneModel?.back) setZoneModel(saved.zoneModel);
      if (saved.zoneStyles) setZoneStyles(saved.zoneStyles);
      if (saved.twoTone) setTwoTone(saved.twoTone);
      setFitType(saved.fitTypeConfirmed === true && fitTypeOptions.includes(saved.fitType) ? saved.fitType : "");
      // Projects saved before category confirmation was introduced already
      // belong to a category-specific template, so preserve that selection.
      setCategoryConfirmed(saved.categoryConfirmed !== false);
      // Extra shirts are ordered explicitly in Team roster. Discard the former
      // hidden Step 2 quantity so legacy projects cannot add an invisible charge.
      setKitType("Full");
      setExtraTeamShirts([]);
      if (saved.logoApplication) setLogoApplication(saved.logoApplication);
      if (typeof saved.insideCollarMessage === "boolean") setInsideCollarMessage(saved.insideCollarMessage);
      if (typeof saved.insideCollarText === "string") setInsideCollarText(saved.insideCollarText);
      if (saved.insideCollarAttachment?.src) setInsideCollarAttachment(saved.insideCollarAttachment);
      if (typeof saved.fanJerseyAdded === "boolean") setFanJerseyAdded(saved.fanJerseyAdded);
      if (Array.isArray(saved.supporterJerseys) && saved.supporterJerseys.length) setSupporterJerseys(normalizeSupporterJerseys(saved.supporterJerseys));
      if (Array.isArray(saved.roster)) setRoster(saved.roster.map((entry) => ({
        ...entry,
        sleevePreference: entry.sleevePreference === "Long" ? "Long" : "Short",
      })));
      if (Number.isFinite(Number(saved.socksQuantity))) setSockQuantityOverride(Math.max(0, Math.min(999, Number(saved.socksQuantity))));
      const delivery = JSON.parse(storage.getItem("delivery:" + key) || "{}");
      if (delivery.contact) setContact(delivery.contact);
      if (delivery.shipping) setShipping(delivery.shipping);
      const savedConcept = saved.aiWorkspaceConcept?.src ? saved.aiWorkspaceConcept : saved.aiUniformPlan?.conceptImage;
      if (savedConcept?.src) {
        setAiWorkspaceConcept(savedConcept);
        setAiCanvasMode("concept");
      }
      if (saved.aiUniformPlan) {
        setAiUniformPlan({
          ...saved.aiUniformPlan,
          conceptImage: savedConcept,
        });
        if (savedConcept?.src) {
          setStudioMode(STUDIO_MODES.AI_OUTPUT);
          setAiCanvasMode("concept");
          setActiveTool("ai");
        }
      }
      setAiDesignApplied(false);
      setStudioMode(STUDIO_MODES.AI_OUTPUT);
      setAiCanvasMode("concept");
      return true;
    } catch {
      return false;
    }
  };

  useEffect(() => {
    if (!storageKey) return;
    restoreSaved(storageKey, activeSport);
    setHydratedStorageKey(storageKey);
  }, [storageKey]); // Restore before autosave is permitted to write this project.

  const discardSaved = () => {
    if (storageKey) {
      try {
        storage.removeItem(storageKey);
        storage.removeItem("delivery:" + storageKey);
      } catch {
        /* nothing to clean up */
      }
    }
    setLayers([]);
    setPlacements3d({});
    setSelectedLayerId(null);
    setSockQuantityOverride(null);
    setAiUniformPlan(null);
    setAiWorkspaceConcept(null);
    setAiVersions([]);
    setAiComparisonPlan(null);
    setAiDesignApplied(false);
    setSockQuantityOverride(null);
    setStudioMode(STUDIO_MODES.AI_OUTPUT);
  };

  useEffect(() => {
    if (!pendingLayer) return;
    setProductionPanMode(false);
    const onKey = (e) => {
      if (e.key === "Escape") setPendingLayer(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingLayer]);

  /** Flat-editor size: layers store it as a percentage of the stage. */
  const setLayerSize2d = (id, size) => updateLayer(id, { size });

  const rotateLayer2d = (id, dir) =>
    setLayers((ls) =>
      ls.map((l) => (l.id === id ? { ...l, rotation: ((l.rotation || 0) + dir * 7.5) % 360 } : l)),
    );

  const setLayerScale = (id, scale) =>
    setPlacements3d((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], scale } } : prev));

  /**
   * Rotates within the plane of the fabric. The decal's other two axes stay
   * pinned to the surface normal, so only this roll is the user's to change —
   * rotating about a world axis would tip the artwork off a curved panel.
   */
  const rotateLayer = async (id, dir) => {
    const { Euler, Quaternion, Vector3 } = await import("three");
    setPlacements3d((prev) => {
      const p = prev[id];
      if (!p) return prev;
      const step = (Math.PI / 24) * dir;
      const e = new Euler().fromArray(p.orientation);
      const q = new Quaternion().setFromEuler(e);
      const axis = new Vector3(0, 0, 1).applyQuaternion(q).normalize();
      q.premultiply(new Quaternion().setFromAxisAngle(axis, step));
      return {
        ...prev,
        [id]: {
          ...p,
          roll: (p.roll ?? 0) + step,
          orientation: new Euler().setFromQuaternion(q).toArray().slice(0, 3),
        },
      };
    });
  };

  /** Applies a preset colourway: [body, trim, accent]. */
  const applyColourway = ([body, trim, accent]) => {
    if (!manualEditingAllowed) return;
    setColors((c) => ({
      ...c,
      body,
      sleeve: body,
      collar: trim,
      shirtStrip: trim,
      sleeveStrip: trim,
      shortsStrip: trim,
      shorts: accent,
      socks: accent,
    }));
  };

  const hasWork = Boolean(
    layers.length
    || Object.keys(placements3d).length
    || aiUniformPlan
    || aiWorkspaceConcept?.src
    || roster.length
    || hasSelectedFit,
  );

  // Closing the tab or hitting the browser's back button bypasses the in-app
  // prompt entirely, so the native one covers that path. Browsers ignore
  // custom wording here and show their own text — that's fine, the point is
  // that the click is interrupted at all.
  useEffect(() => {
    if (!hasWork) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasWork]);

  /** Back button — only interrupts when there's actually something to lose. */
  const handleExit = () => {
    if (hasWork) setExitPrompt(true);
    else setSelectedTemplate(null);
  };

  const selectTemplate = (t, sportSlug = activeSport, nextTool = "ai") => {
    const nextSportConfig = sportConfigFor(sportSlug);
    setActiveSport(sportSlug);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("sport", sportSlug);
      return next;
    });
    setSelectedTemplate(t.slug);
    setFitType("");
    setCategoryConfirmed(false);
    setCollar(t.defaultCollar || nextSportConfig.collarOptions[0]);
    setSleeve(t.defaultSleeve || nextSportConfig.sleeveOptions?.[0] || "Sleeveless");
    // A stock image demonstrates the cut only. New designs always enter on
    // clean white fabric with no artwork carried over from another template.
    setColors({ ...defaultZoneColors });
    setLayers([]);
    setPlacements3d({});
    setSelectedLayerId(null);
    setPendingLayer(null);
    setActiveTool(nextTool);
    setAiDesignerMode("uniform");
    setAiCanvasMode("concept");
    setAiUniformPlan(null);
    setAiWorkspaceConcept(null);
    setAiVersions([]);
    setAiComparisonPlan(null);
    setAiDesignApplied(false);
    setHasUploadedReference(false);
    setStudioMode(STUDIO_MODES.AI_OUTPUT);
    setRosterEntry(newRosterEntry());
    setRoster([]);
    setSockQuantityOverride(null);
    setKitType(kitTypeOptions[0]);
    setExtraTeamShirts([]);
    setFanJerseyAdded(false);
    setSupporterJerseys([newSupporterJersey()]);
    setLogoApplication("Sublimated");
    setInsideCollarMessage(false);
    setInsideCollarText("");
    setInsideCollarAttachment(null);
    setDesignValidationAttempted(false);
    setRosterValidationAttempted(false);
    // Pick up where they left off on this exact kit, if they were here before.
    restoreSaved(`c767:studio:${sportSlug}:${t.slug}`, sportSlug);
  };

  useEffect(() => {
    if (selectedTemplate || !searchParams.has("sport")) return;
    const initialTemplate = primaryTemplateForSport(activeSport);
    if (initialTemplate) selectTemplate(initialTemplate, activeSport, "ai");
  }, []); // Explicit sport links enter the studio; the bare /uniforms route stays on the landing page.

  const changeDesignCategory = (sportSlug) => {
    if (sportSlug === activeSport) {
      setCategoryConfirmed(true);
      return;
    }
    const nextTemplate = primaryTemplateForSport(sportSlug);
    if (!nextTemplate) return;
    if (hasWork && !window.confirm("Changing category loads its matching template. Your current category design is saved and can be restored when you return. Continue?")) return;
    selectTemplate(nextTemplate, sportSlug, "ai");
    setCategoryConfirmed(true);
  };

  const TOOL_FOR_LAYER = { text: "text", skin: "skins", logo: "logo", clipart: "logo" };

  const selectLayer = (id) => {
    if (!manualEditingAllowed) return;
    setSelectedLayerId(id);
    const layer = layers.find((l) => l.id === id);
    // Selecting artwork opens the panel that edits that kind of artwork.
    // Skins previously fell through to "logo", which showed an upload box for
    // something that can't be uploaded.
    if (layer) {
      setActiveTool(TOOL_FOR_LAYER[layer.type] || "logo");
      setView(layer.view || "front");
      if (compact) setMobilePanel("tools");
    }
  };

  /**
   * Arms a click-to-place. Nothing is created yet — the layer is built by
   * commitPendingLayer() once the customer clicks the garment, so it lands
   * exactly where they pointed rather than appearing on the chest and needing
   * to be dragged.
   */
  const armTextPlacement = () => {
    if (!manualEditingAllowed) return;
    setPendingLayer({ type: "text" });
    setActiveTool("text");
  };

  const armLogoPlacement = (e) => {
    if (!manualEditingAllowed) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPendingLayer({ type: "logo", src: reader.result });
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const armBackgroundRemovedArtwork = (file) => {
    if (!manualEditingAllowed) return;
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPendingLayer({ type: "logo", src: reader.result });
    reader.readAsDataURL(file);
    setActiveTool("remove-bg");
  };

  /** Customer's own pattern image, placed like any built-in one. */
  const armPatternUpload = (e) => {
    if (!manualEditingAllowed) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPendingLayer({ type: "skin", src: reader.result });
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const armSkinPlacement = (skinKey) => {
    if (!manualEditingAllowed) return;
    setPendingLayer({
      type: "skin",
      skinKey,
      src: skinDataUri(skinKey, colors.body, colors.shirtStrip),
    });
  };

  /**
   * Builds the armed item. Takes either a 3D surface placement or, in the flat
   * editor, an {x, y} percentage of the stage — the layer is identical either
   * way, only where it lands differs.
   */
  const commitPendingLayer = (placement) => {
    if (!manualEditingAllowed || !pendingLayer) return;
    if (isRestrictedSoccerSockPlacement({ sport: activeSport, ...placement })) {
      setPlacementError("Soccer socks support solid colour only. Logos, text and patterns cannot be placed on socks.");
      return;
    }
    setPlacementError("");
    const id = nextLayerId();

    const is2d = placement && placement.x !== undefined;
    const base = {
      id,
      view: placement?.view || view,
      x: is2d ? placement.x : 50,
      y: is2d ? placement.y : 45,
      zone: placement?.zone,
      rotation: 0,
    };
    const layer =
      pendingLayer.type === "text"
        ? {
            ...base,
            type: "text",
            size: 26,
            text: "YOUR TEXT",
            color: "#1b1a16",
            fontFamily: fontOptions[0].family,
            autoEdit: true,
          }
        : pendingLayer.type === "skin"
        ? { ...base, type: "skin", skinKey: pendingLayer.skinKey, size: 30, src: pendingLayer.src }
        : { ...base, type: "logo", size: 16, src: pendingLayer.src };

    setLayers((ls) => [...ls, layer]);
    // Only a 3D drop carries a world-space transform; a flat-editor click
    // stores its position on the layer itself.
    if (!is2d) setPlacements3d((prev) => ({ ...prev, [id]: placement }));
    setSelectedLayerId(id);
    setPendingLayer(null);
  };

  const addTextLayer = () => {
    if (!manualEditingAllowed) return;
    const id = nextLayerId();
    setLayers((ls) => [
      ...ls,
      {
        id,
        type: "text",
        view,
        x: 50,
        y: 45,
        size: 26,
        rotation: 0,
        // Placeholder rather than empty: a zero-width layer is invisible on
        // the garment, so "Add text" would look like it did nothing. Starting
        // with real words gives something to grab, scale and then retype.
        text: "YOUR TEXT",
        // Dark by default: the garment now opens white, and white-on-white
        // text would look like nothing was added at all.
        color: "#1b1a16",
        fontFamily: fontOptions[0].family,
        // Opens the inline input immediately in the flat editor, mirroring
        // what the 3D view's floating text field does.
        autoEdit: true,
      },
    ]);
    setSelectedLayerId(id);
    setActiveTool("text");
  };

  const addLogoLayer = (e) => {
    if (!manualEditingAllowed) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const id = nextLayerId();
      setLayers((ls) => [
        ...ls,
        { id, type: "logo", view, x: 50, y: 30, size: 16, rotation: 0, src: reader.result },
      ]);
      setSelectedLayerId(id);
      setActiveTool("logo");
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const placeAIArtwork = ({ src, name }) => {
    if (!manualEditingAllowed) return;
    const id = nextLayerId();
    setView("front");
    setLayers((current) => [
      ...current,
      { id, type: "logo", view: "front", x: 50, y: 42, size: 28, rotation: 0, src, name },
    ]);
    setSelectedLayerId(id);
  };

  const currentAiPatternKey = useMemo(
    () => layers.find((layer) => layer.source === "ai-uniform-pattern")?.skinKey || "none",
    [layers],
  );

  const handleAIUniformPlanChange = (plan) => {
    setAiUniformPlan(plan || null);
    if (!plan) {
      setAiWorkspaceConcept(null);
      setAiVersions([]);
      setAiComparisonPlan(null);
      setAiDesignApplied(false);
      if (studioMode !== STUDIO_MODES.AI_GENERATING) setStudioMode(STUDIO_MODES.AI_OUTPUT);
      return;
    }
    if (plan) {
      setMobilePanel("");
      if (plan.conceptImage?.src) setAiWorkspaceConcept(plan.conceptImage);
      if (plan.conceptImage?.src) {
        setAiVersions((current) => {
          if (current.some((version) => version.conceptImage?.src === plan.conceptImage.src)) return current;
          return [...current, { ...plan, versionId: `${Date.now()}-${current.length + 1}` }].slice(-12);
        });
      }
      setStudioMode(STUDIO_MODES.AI_OUTPUT);
      setAiComparisonPlan(null);
      setConversionError("");
      setAiDesignApplied(false);
      setAiCanvasMode("concept");
      setStageMode("edit");
      setView("front");
      setSelectedLayerId(null);
      setPendingLayer(null);
      setActiveTool("ai");
    }
  };

  const handleAIGeneratingChange = useCallback((generating) => {
    if (generating) {
      setStudioMode(STUDIO_MODES.AI_GENERATING);
      setActiveTool("ai");
      setSelectedLayerId(null);
      setPendingLayer(null);
      return;
    }
    setStudioMode((current) => (
      current === STUDIO_MODES.AI_GENERATING && (aiWorkspaceConcept?.src || aiUniformPlan?.conceptImage?.src)
        ? STUDIO_MODES.AI_OUTPUT
        : current === STUDIO_MODES.AI_GENERATING ? STUDIO_MODES.AI_OUTPUT : current
    ));
  }, [aiWorkspaceConcept?.src, aiUniformPlan?.conceptImage?.src]);

  useEffect(() => {
    if (storageKey && hydratedStorageKey !== storageKey) return;
    if (!aiUniformPlan && !aiWorkspaceConcept && studioMode !== STUDIO_MODES.AI_GENERATING) {
      setStudioMode(STUDIO_MODES.AI_OUTPUT);
      setAiComparisonPlan(null);
    }
  }, [aiUniformPlan, aiWorkspaceConcept, studioMode, storageKey, hydratedStorageKey]);

  const restoreAIVersion = (version) => {
    if (!version?.conceptImage?.src) return;
    setAiUniformPlan(version);
    setAiWorkspaceConcept(version.conceptImage);
    setAiComparisonPlan(null);
    setAiCanvasMode("concept");
    setStudioMode(STUDIO_MODES.AI_OUTPUT);
    setStageMode("edit");
    setSelectedLayerId(null);
    setPendingLayer(null);
    setActiveTool("ai");
  };

  const editableSnapshot = useMemo(() => ({ layers, colors, zoneModel, zoneStyles, collar, sleeve, placements3d }), [layers, colors, zoneModel, zoneStyles, collar, sleeve, placements3d]);
  const designHistory = useDesignHistory({
    enabled: manualEditingAllowed,
    identity: `${activeSport}:${selectedTemplate}`,
    snapshot: editableSnapshot,
    onRestore: (saved) => {
      setLayers(saved.layers); setColors(saved.colors); setZoneModel(saved.zoneModel);
      setZoneStyles(saved.zoneStyles); setCollar(saved.collar); setSleeve(saved.sleeve);
      setPlacements3d(saved.placements3d); setPendingLayer(null);
      setSelectedLayerId((id) => saved.layers.some((layer) => layer.id === id) ? id : null);
    },
  });

  const showingAIUniformPreview = Boolean(aiUniformPlan && aiCanvasMode === "production" && !aiDesignApplied);
  const showingAIConcept = Boolean(
    stageMode === "edit"
    && aiWorkspaceConcept?.src
    && strictAIPreview,
  );
  const showingProductionMap = manualEditingAllowed && stageMode === "edit" && aiCanvasMode === "production";
  const showingFoundation = stageMode === "edit" && !aiWorkspaceConcept?.src && !showingProductionMap;
  const detectedHeaderCapabilities = getStudioHeaderCapabilities({
    mode: studioMode,
    workspace: workflowStep.key,
    aiDesignerActive: activeTool === "ai",
    hasAIResult: Boolean(aiUniformPlan || aiWorkspaceConcept),
    canOpenProduction: false,
    hasStorage: Boolean(storageKey),
    showingAIConcept,
    showingProductionMap,
    stageMode,
  });
  const headerCapabilities = {
    ...detectedHeaderCapabilities,
    viewport: workflowStep.key === "design" && stageMode === "edit",
    saveProgress: false,
    openEditableStudio: false,
    svgExport: false,
    settings: workflowStep.key === "design",
    download: false,
  };
  useEffect(() => {
    setZoom(1);
    setAiConceptPan({ x: 0, y: 0 });
    aiConceptDragRef.current = null;
  }, [aiWorkspaceConcept?.src]);
  useEffect(() => {
    if (showingAIConcept) return;
    setZoom(1);
    setAiConceptPan({ x: 0, y: 0 });
    aiConceptDragRef.current = null;
  }, [showingAIConcept]);
  const [stageColors, updateGarmentColors] = useGarmentColors({
    colors, setColors, previewPlan: showingAIUniformPreview ? aiUniformPlan : null,
    setPreviewPlan: setAiUniformPlan, zoneModel, setZoneStyles,
  });
  const appliedAiPattern = useMemo(() => {
    const patternLayers = layers.filter((layer) => layer.source === "ai-uniform-pattern");
    if (!patternLayers.length) return { enabled: false, key: "none", view: "both" };
    const patternViews = new Set(patternLayers.map((layer) => layer.view));
    return {
      enabled: true,
      key: patternLayers[0].skinKey,
      view: patternViews.has("front") && patternViews.has("side") && patternViews.has("back")
        ? "all"
        : patternViews.has("front") && patternViews.has("back")
          ? "both"
          : patternLayers[0].view,
    };
  }, [layers]);
  const stageCollar = showingAIUniformPreview ? aiUniformPlan.collar : collar;
  const stageSleeve = showingAIUniformPreview ? aiUniformPlan.sleeve : sleeve;
  // "Mixed" is an order-level choice: players can receive either short or
  // long sleeves. A single sample garment must never render mismatched arms.
  const renderedStageSleeve = stageSleeve === "Mixed" ? "Short" : stageSleeve;
  const previewProductionLayers = useMemo(
    () => productionLayersFromPlan(aiUniformPlan, { preview: true, sport: activeSport }),
    [aiUniformPlan, activeSport],
  );
  const stageLayers = showingAIUniformPreview
    ? [
        ...layers.filter((layer) => layer.source !== "ai-uniform-element"),
        ...previewProductionLayers,
      ]
    : layers;
  const stageGarmentPattern = showingAIUniformPreview ? aiUniformPlan.pattern : appliedAiPattern;

  const updateLayer = (id, patch) => {
    if (!manualEditingAllowed) return;
    const currentLayer = layers.find((layer) => layer.id === id);
    const updated = currentLayer ? { ...currentLayer, ...patch } : null;
    if (updated && isRestrictedSoccerSockPlacement({ sport: activeSport, ...updated })) {
      setPlacementError("Soccer socks support solid colour only. Artwork remains on its last valid garment position.");
      return;
    }
    setPlacementError("");
    setLayers((current) => current.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer)));
  };

  const updateTextLayout = (id, textLayout) => {
    if (!manualEditingAllowed) return;
    setLayers((current) => current.map((layer) => (
      layer.id === id
        ? { ...layer, textLayout, text: formatProductionText(layer.text || "", textLayout) }
        : layer
    )));
  };

  /**
   * Skins are stored by key, not as a baked image, so they re-render whenever
   * the garment colours change — pick a pattern, then recolour the shirt, and
   * the pattern follows instead of stranding the old palette on the kit.
   */
  const addSkinLayer = (skinKey) => {
    const id = nextLayerId();
    setLayers((ls) => [
      ...ls,
      {
        id,
        type: "skin",
        skinKey,
        view,
        x: 50,
        y: 45,
        size: 30,
        rotation: 0,
        src: skinDataUri(skinKey, colors.body, colors.shirtStrip),
      },
    ]);
    setSelectedLayerId(id);
  };

  // Re-bake every skin's artwork when the palette moves.
  useEffect(() => {
    setLayers((ls) => {
      let changed = false;
      const next = ls.map((l) => {
        if (l.type !== "skin" || !l.skinKey) return l;
        const src = skinDataUri(l.skinKey, colors.body, colors.shirtStrip);
        if (src === l.src) return l;
        changed = true;
        return { ...l, src };
      });
      return changed ? next : ls;
    });
  }, [colors.body, colors.shirtStrip]);

  const duplicateLayer = (id) => {
    if (!manualEditingAllowed) return;
    const source = layers.find((l) => l.id === id);
    if (!source) return;
    const newId = nextLayerId();
    setLayers((ls) => [
      ...ls,
      { ...source, id: newId, x: Math.min(90, source.x + 6), y: Math.min(90, source.y + 6) },
    ]);
    const sourcePlacement = placements3d[id];
    if (sourcePlacement) {
      setPlacements3d((current) => ({
        ...current,
        [newId]: {
          ...sourcePlacement,
          position: sourcePlacement.position ? [...sourcePlacement.position] : sourcePlacement.position,
          orientation: sourcePlacement.orientation ? [...sourcePlacement.orientation] : sourcePlacement.orientation,
        },
      }));
    }
    setSelectedLayerId(newId);
  };

  const removeLayer = (id) => {
    if (!manualEditingAllowed) return;
    setLayers((ls) => ls.filter((l) => l.id !== id));
    if (selectedLayerId === id) setSelectedLayerId(null);
  };

  const reorderLayer = (id, direction) => {
    if (!manualEditingAllowed) return;
    setLayers((ls) => {
      const sameView = ls.filter((l) => l.view === view);
      const idx = sameView.findIndex((l) => l.id === id);
      const swapWith = direction === "up" ? idx + 1 : idx - 1;
      if (swapWith < 0 || swapWith >= sameView.length) return ls;
      const a = sameView[idx];
      const b = sameView[swapWith];
      const globalA = ls.findIndex((l) => l.id === a.id);
      const globalB = ls.findIndex((l) => l.id === b.id);
      const next = [...ls];
      [next[globalA], next[globalB]] = [next[globalB], next[globalA]];
      return next;
    });
  };

  const addToRoster = () => {
    if (!rosterEntry.name.trim() || !validRosterEntryQuantity(rosterEntry.quantity)) return;
    setRoster((r) => [
      ...r,
      {
        ...rosterEntry,
        quantity: Number(rosterEntry.quantity),
        id: `${Date.now()}-${r.length}`,
      },
    ]);
    setRosterEntry(newRosterEntry());
    setRosterValidationAttempted(false);
  };
  const removeFromRoster = (id) => setRoster((r) => r.filter((entry) => entry.id !== id));

  const importRosterCsv = (text) => {
    const rows = parseCsv(text);
    if (rows.length < 2) throw new Error("The CSV needs a header row and at least one player.");

    const normalise = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
    const headers = rows[0].map(normalise);
    const valueFor = (row, aliases) => {
      const index = headers.findIndex((header) => aliases.includes(header));
      return index >= 0 ? row[index]?.trim() || "" : "";
    };
    const imported = rows
      .slice(1)
      .map((row, index) => {
        const name = valueFor(row, ["name", "player", "playername", "fullname"]);
        const shirtSize = valueFor(row, ["shirtsize", "jerseysize", "topsize"]).toUpperCase();
        const shortSize = valueFor(row, ["shortsize", "shortssize", "pantssize", "bottomsize"]).toUpperCase();
        const quantity = valueFor(row, ["quantity", "qty"]);
        const error = !name ? "Enter a player name in the Name column."
          : !shirtSizeOptions.includes(shirtSize) || !shortSizeOptions.includes(shortSize)
            ? "Choose valid shirt and bottom sizes (" + shirtSizeOptions.join(", ") + ")."
            : !validRosterEntryQuantity(quantity) ? rosterQuantityHint : "";
        if (error) throw new Error(`CSV row ${index + 2}. ${error} No rows imported.`);
        return {
          ...newRosterEntry(),
          id: `${Date.now()}-csv-${index}`,
          name,
          number: valueFor(row, ["number", "shirtnumber", "jerseynumber"]),
          shirtSize,
          shortSize,
          sleevePreference: valueFor(row, ["sleeve", "sleevelength", "sleevepreference"]).toLowerCase() === "long" ? "Long" : "Short",
          quantity: Number(quantity),
          notes: valueFor(row, ["notes", "note", "comments"]),
        };
      });
    setRoster((current) => [...current, ...imported]);
    return imported.length;
  };

  // Orders carry the actual AI preview; no manual canvas or production export is created.
  const capturePreview = async () => aiWorkspaceConcept?.src || null;

  const buildUniformPayload = (previewImage = null, orderContact = contact) => {
    const unitCount = rosterUnitCount(roster);
    const categoryPricing = uniformPricingFor(activeSport);
    return {
      template: template?.name || "Blank Canvas",
      templateSlug: selectedTemplate || "blank-canvas",
      sport: activeSport,
      collar,
      sleeve,
      colors,
      fitType,
      kitType: "Full",
      extraTeamShirts: [],
      logoApplication,
      insideCollarMessage,
      insideCollarText,
      insideCollarAttachment: insideCollarMessage ? insideCollarAttachment : null,
      fanJerseyAdded,
      supporterJerseys: fanJerseyAdded ? supporterJerseys : [],
      unitPrice,
      grandTotal: unitPrice * unitCount + mixedSleeveSurcharge(sleeve, roster)
        + supporterJerseyTotal(fanJerseyAdded ? supporterJerseys : [], categoryPricing.shirtPrice),
      layers,
      placements3d,
      designMode: stageMode === "3d" ? "3d" : "flat",
      roster,
      socksQuantity,
      contact: orderContact,
      previewImage,
      projectId: designSecurityContext?.projectId || "",
      aiDesignName: aiUniformPlan?.name || aiWorkspaceConcept?.name || null,
      aiDesignSummary: aiUniformPlan?.summary || null,
      aiPromptHistory: readDesignPromptHistory(storage, activeSport),
    };
  };

  const combinedOrderDesigns = (currentPayload) => [
    ...orderDesigns.filter((item) => item.id !== editingOrderDesignId).map((item) => item.payload),
    currentPayload,
  ];

  const saveCurrentOrderDesign = async () => {
    if (!editingOrderDesignId && orderDesigns.length >= 10) {
      throw new Error("A single order can contain up to 10 uniform designs.");
    }
    const preview = await capturePreview();
    const item = createUniformOrderDesign(buildUniformPayload(preview), editingOrderDesignId);
    setOrderDesigns((current) => upsertUniformOrderDesign(current, item));
    setEditingOrderDesignId(item.id);
    return item;
  };

  const startAnotherOrderDesign = async () => {
    const savedCurrentDesign = editingOrderDesignId && orderDesigns.some((item) => item.id === editingOrderDesignId);
    const designCountAfterSave = orderDesigns.length + (savedCurrentDesign ? 0 : 1);
    if (designCountAfterSave >= 10) {
      throw new Error("This order already contains the maximum of 10 uniform designs.");
    }
    await saveCurrentOrderDesign();
    const nextTemplate = primaryTemplateForSport(activeSport);
    restoreDesignPromptHistory(storage, activeSport, []);
    discardSaved();
    if (nextTemplate) selectTemplate(nextTemplate, activeSport, "ai");
    setEditingOrderDesignId("");
    setDesignPromptSessionKey(`new-${Date.now()}`);
    setCategoryConfirmed(false);
    setFitType("");
    setActiveTool("ai");
  };

  const editSavedOrderDesign = (item) => {
    const payload = item?.payload;
    if (!payload) return;
    restoreDesignPromptHistory(storage, payload.sport || activeSport, payload.aiPromptHistory || []);
    const savedTemplate = templates.find((candidate) => candidate.slug === payload.templateSlug)
      || primaryTemplateForSport(payload.sport)
      || primaryTemplateForSport(activeSport);
    if (savedTemplate) selectTemplate(savedTemplate, payload.sport || activeSport, "ai");
    setEditingOrderDesignId(item.id);
    setDesignPromptSessionKey(item.id);
    setCategoryConfirmed(true);
    setFitType(payload.fitType || "");
    setCollar(payload.collar || "Crew");
    setSleeve(payload.sleeve || "Short");
    setColors(normalizeZoneColors(payload.colors || defaultZoneColors));
    setLayers(payload.layers || []);
    setPlacements3d(payload.placements3d || {});
    setRoster(payload.roster || []);
    setSockQuantityOverride(Number.isFinite(Number(payload.socksQuantity)) ? Number(payload.socksQuantity) : null);
    setLogoApplication(payload.logoApplication || "Sublimated");
    setInsideCollarMessage(Boolean(payload.insideCollarMessage));
    setInsideCollarText(payload.insideCollarText || "");
    setInsideCollarAttachment(payload.insideCollarAttachment || null);
    setFanJerseyAdded(Boolean(payload.fanJerseyAdded));
    setSupporterJerseys(payload.supporterJerseys?.length ? normalizeSupporterJerseys(payload.supporterJerseys) : [newSupporterJersey()]);
    setDesignSecurityContext((current) => ({ ...current, projectId: payload.projectId || current?.projectId || "" }));
    setAiWorkspaceConcept(payload.previewImage ? {
      src: payload.previewImage,
      name: payload.aiDesignName || payload.template || "Saved design",
    } : null);
    setActiveTool("ai");
  };

  const removeSavedOrderDesign = (id) => {
    setOrderDesigns((current) => removeUniformOrderDesign(current, id));
    if (editingOrderDesignId === id) setEditingOrderDesignId("");
  };

  const handleRequestQuote = async (requestedContact = contact) => {
    const quoteContact = requestedContact && typeof requestedContact === "object"
      ? { ...contact, ...requestedContact }
      : contact;
    const quoteContactValid = quoteContact.name.trim().length > 1
      && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(quoteContact.email.trim());
    if (!hasSelectedFit) {
      setQuoteError("Select Men, Women or Youth in Design before continuing.");
      return;
    }
    if (!minimumKitsMet) {
      setQuoteError(`Minimum order: ${minimumKits} full kits. Extra shirts do not count toward this minimum.`);
      return;
    }
    if (!socksQuantityValid) {
      setQuoteError(`Socks quantity must be ${requiredSocksQuantity} to match the full-kit order.`);
      return;
    }
    if (!quoteContactValid) {
      setQuoteError("Add your name and a valid email so we can send the quote back to you.");
      return;
    }

    const preview = await capturePreview();
    setPreviewImg(preview);

    setQuoteError(null);
    setSubmittingQuote(true);
    try {
      const current = buildUniformPayload(preview, quoteContact);
      const designs = combinedOrderDesigns(current);
      const result = await submitUniformQuote({
        ...current,
        designs,
        grandTotal: designs.reduce((total, design) => total + Math.max(0, Number(design.grandTotal) || 0), 0),
      });
      if (result?.confirmationEmailSent === false) {
        throw new Error(result.message || "Your quote was saved, but the confirmation email could not be sent. Please contact Connect767 support.");
      }
      setSubmittedEmail(quoteContact.email.trim());
      setSubmitted(true);
    } catch (err) {
      setQuoteError(err.message || "Couldn't send your quote request. Please try again.");
    } finally {
      setSubmittingQuote(false);
    }
  };

  if (submitted) {
    return (
      <div className="mt-16 flex min-h-[100dvh] items-center justify-center px-4 ">
        <div className="text-center max-w-lg">
          {previewImg && (
            <img
              src={previewImg}
              alt="Your jersey design"
              className="w-40 h-auto mx-auto mb-6 rounded-xl border border-background-200/70 shadow-sm"
            />
          )}
          <div className="w-16 h-16 mx-auto flex items-center justify-center rounded-full bg-primary-100 text-primary-600 mb-6">
            <i className="ri-check-line text-3xl" />
          </div>
          <h1 className="font-heading text-3xl font-light text-foreground-950 mb-3">
            Quote request received
          </h1>
          <p className="text-sm text-foreground-600 font-label mb-8">
            We've got your {rosterUnitCount(roster)}-kit roster for the {template?.name || "Blank Canvas"}{" "}
            design. Our team will follow up with a production proof and pricing within one
            business day.
          </p>
          {submittedEmail && (
            <p className="-mt-5 mb-8 text-xs font-label text-foreground-500">
              A confirmation email was queued to <strong>{submittedEmail}</strong>. Check your spam or junk folder if it does not arrive shortly.
            </p>
          )}
          <Button to="/" icon="ri-arrow-right-line">
            Back to home
          </Button>
        </div>
      </div>
    );
  }

  // ---------- AI Design Studio entry ----------
  if (!selectedTemplate) {
    const studioEntryTemplate = { slug: "blank-canvas", defaultCollar: "Crew", defaultSleeve: "Short" };
    const studioCoverTemplates = sports.map((sport) => ({
      sport,
      template: templates.find((candidate) => candidate.sportSlug === sport.slug && candidate.slug !== "blank-canvas"),
    })).filter(({ template }) => Boolean(template));

    return (
      <div data-testid="uniform-entry-page" className="min-h-[100dvh] bg-[linear-gradient(145deg,#f8f3e9_0%,#fffdf8_48%,#eef8f1_100%)] pt-16 text-foreground-950 md:pt-20">
        <Header showQuickNavigation={false} />
        <div className="mx-auto max-w-[84rem] px-3 py-6 md:px-8 md:py-8">
          <section className="mb-4 flex justify-end">
            <ol className="grid grid-cols-3 overflow-hidden rounded-xl border border-background-300/80 bg-background-50/80 shadow-[0_8px_24px_rgba(69,48,30,.05)] backdrop-blur-sm">
              {["Design", "Team roster", "Review & quote"].map((label, index) => (
                <li
                  key={label}
                  className="flex min-w-0 flex-col gap-0.5 border-l border-background-200/80 px-3 py-2.5 first:border-l-0"
                >
                  <span className="text-[8px] font-bold uppercase tracking-[0.14em] text-foreground-400">
                    Step {index + 1}
                  </span>
                  <span className="text-xs font-semibold capitalize text-foreground-700">{label}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="raised-panel">
            <div data-testid="studio-entry-brand" className="flex items-center justify-center gap-3 pb-3 sm:pb-4">
              <img
                data-testid="studio-entry-ai-logo"
                src="/connect767-ai-logo-transparent.png"
                alt="Connect767 AI"
                className="h-12 w-12 shrink-0 object-contain sm:h-14 sm:w-14"
              />
              <div className="min-w-0 text-left">
                <p className="font-label text-[9px] font-bold uppercase tracking-[0.2em] text-primary-700">
                  Custom Uniform Studio
                </p>
                <h1 className="font-heading text-2xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-3xl">
                  {uniformStudioContent.heading}
                </h1>
              </div>
            </div>
            <p className="mx-auto mb-4 max-w-2xl text-center text-sm leading-relaxed text-foreground-700 sm:mb-5">
              {uniformStudioContent.intro}
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <button
                type="button"
                aria-label="Design Your Own Uniform"
                onClick={() => selectTemplate(studioEntryTemplate, "soccer", "ai")}
                className="group relative block min-h-[380px] w-full overflow-hidden rounded-[20px] border border-primary-300/80 bg-[#123126] text-left shadow-[0_18px_44px_rgba(0,74,45,.14)] transition duration-300 hover:-translate-y-0.5 hover:border-primary-400 hover:shadow-[0_24px_54px_rgba(0,74,45,.2)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary-200 cursor-pointer"
              >
                <span className="absolute inset-0 grid grid-cols-3 grid-rows-2" aria-hidden="true">
                  {studioCoverTemplates.map(({ sport }, index) => (
                    <span key={sport.slug} className="relative flex min-h-0 min-w-0 items-center justify-center overflow-hidden border border-white/[0.04] bg-[radial-gradient(circle_at_center,rgba(255,255,255,.08),transparent_70%)] p-3">
                      <img
                        data-testid="studio-cover-category"
                        src={`/uploads/studio-entry/${sport.slug}.webp`}
                        width={sport.slug === "netball" ? 267 : 400}
                        height="400"
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-auto w-auto max-h-full max-w-full select-none object-contain opacity-80 drop-shadow-[0_8px_10px_rgba(0,0,0,.25)] transition duration-300 group-hover:scale-[1.02] group-hover:opacity-100"
                      />
                      <span data-testid="studio-cover-category-label" className={`absolute left-2 rounded-full border border-white/10 bg-black/20 px-2 py-1 font-label text-[7px] font-bold uppercase tracking-[0.12em] text-white/65 backdrop-blur-sm ${index < 3 ? "top-2" : "bottom-2"}`}>
                        {categoryDetails[sport.slug]?.title || sport.label}
                      </span>
                    </span>
                  ))}
                </span>
                <span className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(4,18,11,.8)_0%,rgba(4,18,11,.48)_32%,rgba(4,18,11,.12)_76%)]" aria-hidden="true" />
                <span className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center text-white">
                  <strong className="font-heading text-3xl font-semibold">Design Your Own Uniform</strong>
                  <span className="mt-2 text-xs text-white/70 sm:text-sm">Choose a category to begin.</span>
                  <span className="mt-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-primary-500 text-lg shadow-[0_10px_24px_rgba(0,0,0,.25)] transition group-hover:translate-x-1 group-hover:bg-primary-400"><i className="ri-arrow-right-line" /></span>
                </span>
              </button>
              <Link to="/shop?category=ready-made-designs" aria-label="Shop Pre-Design Uniforms" className="group relative flex min-h-[380px] flex-col overflow-hidden rounded-[20px] border border-primary-300/80 bg-[#fffdf8] text-left shadow-[0_18px_44px_rgba(0,74,45,.08)] transition duration-300 hover:-translate-y-0.5 hover:border-primary-400 hover:shadow-[0_24px_54px_rgba(0,74,45,.14)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary-200">
                <span className="relative block h-[188px] shrink-0 overflow-hidden bg-[#063021]" aria-hidden="true">
                  <img
                    data-testid="ready-made-cover-image"
                    src="/uploads/studio-entry/ready-made-cover.webp"
                    width="1440"
                    height="481"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    style={{ height: "100%" }}
                    className="h-full w-full object-cover object-right transition duration-500 group-hover:scale-[1.025]"
                  />
                  <span className="absolute inset-0 bg-[linear-gradient(90deg,rgba(2,25,16,.3),transparent_55%)]" />
                  <span className="absolute bottom-3 left-4 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 font-label text-[9px] font-bold uppercase tracking-[.13em] text-white backdrop-blur-sm sm:bottom-auto sm:left-5 sm:top-5"><i className="ri-shopping-bag-3-line text-sm" />Ready to order</span>
                </span>
                <span className="flex flex-1 flex-col items-start p-5 sm:p-6">
                  <strong className="block font-heading text-[26px] font-semibold leading-tight sm:text-[28px]">Pre-Design Uniforms</strong>
                  <span className="mt-2 block max-w-md text-[13px] leading-relaxed text-foreground-600">Choose a finished design, then add your team’s sizes and quantities.</span>
                  <span className="mt-4 inline-flex items-center gap-3 rounded-full bg-primary-700 px-4 py-2.5 text-xs font-bold text-white transition group-hover:bg-primary-600">Shop designs<i className="ri-arrow-right-line text-base transition group-hover:translate-x-0.5" aria-hidden="true" /></span>
                </span>
              </Link>
            </div>
          </section>
          <div className="mt-5 grid gap-3 md:grid-cols-3">
            {uniformStudioContent.sections.map(({ heading, text }) => (
              <section key={heading} className="rounded-2xl border border-background-200 bg-background-50 p-4 sm:p-5">
                <h2 className="font-heading text-lg font-semibold leading-snug text-foreground-950">{heading}</h2>
                <p className="mt-2 text-sm leading-relaxed text-foreground-700">{text}</p>
              </section>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const uniformSetupPanel = <UniformSetupPanel
    aiOnly={!manualEditingAllowed}
    designProps={{ sport: activeSport, collar, setCollar, sleeve, setSleeve, colors: stageColors, setColors: updateGarmentColors, onHoverZone: setHoverZone, twoTone, setTwoTone }}
    optionsProps={{ sport: activeSport, fitType, setFitType, kitType, setKitType, extraTeamShirts, setExtraTeamShirts, logoApplication, setLogoApplication, insideCollarMessage, setInsideCollarMessage, insideCollarText, setInsideCollarText, insideCollarAttachment, setInsideCollarAttachment, showFitAlert: true, highlightMissing: designValidationAttempted }}
  />;

  const categoryRequiredPanel = (
    <section
      id="category-selection-required"
      aria-labelledby="required-category-title"
      className={`shrink-0 rounded-xl border-2 bg-white p-2 shadow-sm ${!categoryConfirmed && designValidationAttempted ? "border-accent-400 ring-2 ring-accent-300" : "border-primary-500"}`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div>
          <h3 id="required-category-title" className="text-xs font-bold text-foreground-900">Uniform Category</h3>
          <p className="text-[8px] text-foreground-500">Choose a category, then its required fit.</p>
        </div>
        <RequiredIndicator />
      </div>
      {!categoryConfirmed && <div role="alert" className="mb-2 flex items-center gap-2 rounded-lg border border-accent-300 bg-accent-50 px-2.5 py-1.5 text-accent-950">
        <i className="ri-error-warning-fill text-sm text-accent-600" aria-hidden="true" />
        <p className="text-[10px] font-semibold">Select a category to continue to Team roster.</p>
      </div>}
      <div className="grid grid-cols-2 gap-1" role="group" aria-label="Uniform category (required)">
        {sports.map((sport) => {
          const selected = categoryConfirmed && sport.slug === activeSport;
          const details = categoryDetails[sport.slug] || { title: sport.label };
          return (
            <button
              key={sport.slug}
              type="button"
              aria-pressed={selected}
              aria-label={`${details.title} category`}
              onClick={() => changeDesignCategory(sport.slug)}
              className={`relative flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border px-1.5 py-1 text-left transition ${selected ? "border-primary-700 bg-primary-700 text-white shadow-sm" : "border-background-300 bg-background-50 text-foreground-900 hover:border-primary-400 hover:bg-primary-50"}`}
            >
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md text-xs ${selected ? "bg-white/15" : "bg-primary-50 text-primary-700"}`}><i className={sport.icon || "ri-shirt-line"} /></span>
              <strong className="min-w-0 truncate text-[10px] leading-tight">{details.title}</strong>
              {selected && <i className="ri-check-line absolute right-1.5 top-1.5 text-xs" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <div className="mt-2 border-t border-background-200 pt-2">
        <OptionsPanel
          sport={activeSport}
          fitType={fitType}
          setFitType={setFitType}
          kitType={kitType}
          setKitType={setKitType}
          logoApplication={logoApplication}
          setLogoApplication={setLogoApplication}
          insideCollarMessage={insideCollarMessage}
          setInsideCollarMessage={setInsideCollarMessage}
          insideCollarText={insideCollarText}
          setInsideCollarText={setInsideCollarText}
          insideCollarAttachment={insideCollarAttachment}
          setInsideCollarAttachment={setInsideCollarAttachment}
          section="fitOnly"
          showFitAlert={false}
          highlightMissing={designValidationAttempted}
        />
      </div>
    </section>
  );

  const categorySelectionPanel = (
    <aside
      aria-label="Sport category selection"
      className="flex max-h-[48dvh] min-h-0 w-full min-w-0 max-w-none flex-shrink-0 flex-col border-b border-background-300 bg-[#f8f7f2] text-foreground-950 shadow-[0_18px_44px_rgba(0,0,0,.2)] md:max-h-none md:w-[360px] md:min-w-[340px] md:max-w-[380px] md:border-b-0 md:border-r md:shadow-[18px_0_44px_rgba(0,0,0,.2)] xl:w-[380px]"
    >
      <header className="flex flex-shrink-0 items-center gap-3 border-b border-background-200 bg-white px-4 py-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-700 text-lg text-white"><i className="ri-apps-2-line" /></span>
        <span className="min-w-0">
          <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-primary-700">Step 1</span>
          <h2 className="font-heading text-lg font-semibold leading-tight">Choose a Category</h2>
          <p className="text-[10px] text-foreground-500">Loads the correct AI uniform foundation</p>
        </span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        <div className="grid grid-cols-2 gap-2" role="list" aria-label="Available sport categories">
          {sports.map((sport) => {
            const selected = sport.slug === activeSport;
            const categoryTemplate = primaryTemplateForSport(sport.slug);
            const details = categoryDetails[sport.slug] || { title: sport.label, description: "Custom teamwear" };
            return (
              <button
                key={sport.slug}
                type="button"
                aria-pressed={selected}
                aria-label={`${details.title} category`}
                onClick={() => changeDesignCategory(sport.slug)}
                className={`group relative flex min-h-[112px] cursor-pointer flex-col items-start justify-between overflow-hidden rounded-2xl border p-3 text-left transition ${
                  selected
                    ? "border-primary-600 bg-primary-700 text-white shadow-[0_10px_24px_rgba(0,116,73,.2)]"
                    : "border-background-300 bg-white text-foreground-900 hover:-translate-y-0.5 hover:border-primary-400 hover:shadow-md"
                }`}
              >
                <span className={`flex h-9 w-9 items-center justify-center rounded-xl text-lg ${selected ? "bg-white/15" : "bg-primary-50 text-primary-700"}`}>
                  <i className={sport.icon || "ri-shirt-line"} aria-hidden="true" />
                </span>
                <span className="mt-3 block min-w-0">
                  <strong className="block text-xs leading-tight">{details.title}</strong>
                  <span className={`mt-1 block truncate text-[9px] ${selected ? "text-white/65" : "text-foreground-500"}`}>{categoryTemplate?.name || "AI foundation"}</span>
                </span>
                {selected && <i className="ri-check-line absolute right-3 top-3 text-base" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <div className="mt-3 rounded-2xl border border-primary-200 bg-primary-50 p-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-lg text-primary-700 shadow-sm">
              <i className={sports.find((sport) => sport.slug === activeSport)?.icon || "ri-shirt-line"} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <strong className="block text-xs text-primary-950">{categoryDetails[activeSport]?.title}</strong>
              <span className="mt-0.5 block text-[9px] leading-relaxed text-foreground-600">{categoryDetails[activeSport]?.description}</span>
            </span>
          </div>
        </div>
      </div>
      <footer className="flex-shrink-0 border-t border-background-200 bg-white p-3 shadow-[0_-10px_28px_rgba(31,43,35,.08)]">
        <button
          type="button"
          onClick={continueWorkflow}
          className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-3 text-sm font-bold text-white shadow-[0_10px_24px_rgba(0,116,73,.22)] transition hover:bg-primary-500"
        >
          Continue to AI Design <i className="ri-arrow-right-line text-base" aria-hidden="true" />
        </button>
      </footer>
    </aside>
  );

  const headerTileClass = "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition";
  const headerIconTileClass = "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition";
  const renderCanvasControls = () => {
    if (!headerCapabilities.openAIPreview && !headerCapabilities.discardAI && !headerCapabilities.viewport) return null;
    return (
      <div className="flex max-w-full shrink-0 flex-nowrap items-center justify-end gap-2">
        {headerCapabilities.openAIPreview && <button
          type="button"
          onClick={() => switchAICanvasMode("concept")}
          className={`${headerTileClass} min-w-[104px] cursor-pointer border-accent-400/55 bg-accent-500 text-white hover:bg-accent-600`}
        >
          AI preview
        </button>}
        {headerCapabilities.discardAI && (
          <button
            type="button"
            aria-label="Discard AI design"
            title="Discard design"
            onClick={() => {
              setAiUniformPlan(null);
              setAiWorkspaceConcept(null);
              setAiVersions([]);
              setAiComparisonPlan(null);
              setAiDesignApplied(false);
              setAiCanvasMode("concept");
              setStudioMode(STUDIO_MODES.AI_OUTPUT);
            }}
            className={`${headerIconTileClass} cursor-pointer border-white/10 bg-white/[0.035] text-white/55 hover:bg-white/10 hover:text-white`}
          >
            <i className="ri-delete-bin-line" />
          </button>
        )}
        {headerCapabilities.viewport && (
          <div className="inline-flex h-9 shrink-0 items-center rounded-lg border border-white/10 bg-white/[0.035] px-0.5">
            {showingProductionMap && <button type="button" aria-label="Pan production map" aria-pressed={productionPanMode} title="Pan mode: drag anywhere. Turn off to edit artwork. Alt-drag also pans." disabled={Boolean(pendingLayer)} onClick={() => setProductionPanMode((current) => !current)} className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-md disabled:opacity-40 ${productionPanMode ? "bg-primary-600 text-white" : "text-background-50/60 hover:bg-white/10 hover:text-background-50"}`}><i className="ri-hand-line text-xs" /></button>}
            <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => setClampedZoom((value) => value - 0.1)} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-background-50/60 hover:bg-white/10 hover:text-background-50"><i className="ri-subtract-line text-xs" /></button>
            <span className="w-11 text-center font-label text-[10px] tabular-nums text-background-50/70">{Math.round(zoom * 100)}%</span>
            <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => setClampedZoom((value) => value + 0.1)} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-background-50/60 hover:bg-white/10 hover:text-background-50"><i className="ri-add-line text-xs" /></button>
            {showingAIConcept && <button type="button" aria-label="Reset design view" title="Reset view" onTouchEnd={resetAIConceptView} onClick={resetAIConceptView} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-background-50/60 hover:bg-white/10 hover:text-background-50"><i className="ri-focus-3-line text-xs" /></button>}
            {(showingProductionMap || showingFoundation) && <button type="button" aria-label={showingFoundation ? "Fit uniform preview" : "Fit production map"} title="Reset zoom and pan" onTouchEnd={() => productionViewportRef.current?.reset()} onClick={() => productionViewportRef.current?.reset()} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-background-50/60 hover:bg-white/10 hover:text-background-50"><i className="ri-focus-3-line text-xs" /></button>}
          </div>
        )}
      </div>
    );
  };

  // ---------- The studio itself: fills the viewport beneath site navigation ----------

  return (
    <div ref={shellRef} onClickCapture={rememberUniformReturn} data-testid="uniform-studio-workspace" data-mobile-panel={mobilePanel} data-keyboard-open={keyboardOpen} data-draft-save-status={draftSaveStatus} className="uniform-studio-shell flex flex-col overflow-hidden bg-[#10110f] text-background-50">
      <header className="studio-header relative z-40 flex-shrink-0 items-center border-b border-white/[0.06] bg-[#12130f] px-3 py-1.5 pt-[max(.375rem,env(safe-area-inset-top))] sm:px-5">
        <button
          type="button"
          aria-label="Back"
          onClick={handleExit}
          className="inline-flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-semibold text-background-50/60 transition hover:bg-white/[0.06] hover:text-background-50"
        >
          <i className="ri-arrow-left-line" />
          <span className="studio-back-label">Back</span>
        </button>
        <nav
          aria-label="Uniform order progress"
          className="studio-workflow min-w-0"
        >
          <div className="studio-workflow-steps mx-auto flex items-center gap-2">
            {studioWorkflow.map((step, index) => {
              const active = index === workflowIndex;
              const complete = index < workflowIndex;
              const locked = (step.key !== "design" && !canContinueDesign)
                || (step.key === "review" && (!rosterReadyForReview || (hasRosterDraft && workflowStep.key !== "roster")));
              const stepDescription = step.key === "design" && categoryConfirmed
                ? `${categoryDetails[activeSport]?.title || "Category"} · ${hasSelectedFit ? fitType : "Fit required"}`
                : step.description;
              return (
                <div key={step.key} className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    aria-current={active ? "step" : undefined}
                    disabled={locked}
                    onClick={() => openWorkflowStep(index)}
                    className={`group flex min-h-[68px] w-[240px] shrink-0 items-center gap-3 rounded-xl border px-4 py-2.5 text-left transition sm:w-[270px] lg:w-[300px] ${
                      active
                        ? "cursor-pointer border-primary-400/45 bg-primary-700 text-white shadow-[0_8px_22px_rgba(0,116,73,0.2)]"
                        : complete
                          ? "cursor-pointer border-primary-700/35 bg-primary-950/35 text-primary-100 hover:bg-primary-950/55"
                          : locked
                            ? "cursor-not-allowed border-white/[0.04] bg-white/[0.02] text-background-50/25"
                            : "cursor-pointer border-white/[0.07] bg-white/[0.025] text-background-50/55 hover:border-white/[0.14] hover:bg-white/[0.06] hover:text-background-50/80"
                    }`}
                  >
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-sm font-bold ${
                      active
                        ? "border-white/20 bg-white/15"
                        : complete
                          ? "border-primary-500/35 bg-primary-700 text-white"
                          : "border-white/[0.08] bg-white/[0.05]"
                    }`}>
                      {complete ? <i className="ri-check-line" /> : locked ? <i className="ri-lock-line" /> : step.step}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 whitespace-nowrap text-sm font-bold capitalize">
                        <i className={`${step.icon} text-base opacity-70`} />
                        {step.label}
                      </span>
                      <span className={`mt-0.5 hidden whitespace-nowrap text-[10px] sm:block ${active ? "text-white/70" : "text-current opacity-55"}`}>
                        {stepDescription}
                      </span>
                    </span>
                  </button>
                  {index < studioWorkflow.length - 1 && (
                    <span
                      aria-hidden="true"
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-sm transition ${
                        complete
                          ? "border-primary-500/35 bg-primary-950/50 text-primary-300"
                          : "border-white/[0.07] bg-white/[0.025] text-background-50/30"
                      }`}
                    >
                      <i className="ri-arrow-right-line" />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </nav>
        <div className="studio-header-actions flex min-w-0 items-center gap-2 overflow-visible">
          <StudioAccountMenu verified={designSecurityContext?.authenticated === true} />
          {workflowStep.key === "design" && <>
            <div className="studio-view-actions">{renderCanvasControls()}</div>
          </>}
          {headerCapabilities.refineAI && (
            <button
              type="button"
              onClick={openAIDesigner}
              className={`${headerTileClass} cursor-pointer border-primary-400/45 bg-primary-700 text-white hover:border-primary-300 hover:bg-primary-600`}
              aria-label="Refine uniform with AI"
            >
              <i className="ri-magic-line" />
              <span className="hidden lg:inline">Refine with AI</span>
              <span className="lg:hidden">Refine</span>
            </button>
          )}

          {headerCapabilities.settings && <button
            type="button"
            onClick={() => setStudioSettingsOpen(true)}
            aria-label="Studio settings"
            title="AI Studio Settings"
            aria-haspopup="dialog"
            aria-expanded={studioSettingsOpen}
            className="studio-settings-trigger inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/5 text-background-50/75 transition hover:border-primary-500/45 hover:bg-primary-950/45 hover:text-primary-100"
          >
              <i className="ri-settings-3-line text-base" aria-hidden="true" />
          </button>}
        </div>
      </header>

      {studioSettingsOpen && (
        <div
          className="fixed inset-0 z-[75] flex justify-end bg-foreground-950/55 backdrop-blur-[2px]"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setStudioSettingsOpen(false);
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="studio-settings-title"
            aria-label="AI Studio settings"
            className="flex h-full w-full max-w-[390px] flex-col border-l border-background-300 bg-[#f8f7f2] text-foreground-950 shadow-[-24px_0_70px_rgba(0,0,0,.38)]"
          >
            <header className="flex items-center justify-between gap-4 border-b border-background-200 bg-white px-5 py-4">
              <span className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-700 text-white"><i className="ri-settings-3-line" /></span>
                <span><h2 id="studio-settings-title" className="font-heading text-lg font-semibold">AI Studio Settings</h2><p className="text-[10px] text-foreground-500">AI workspace and canvas appearance</p></span>
              </span>
              <button type="button" onClick={() => setStudioSettingsOpen(false)} aria-label="Close studio settings" className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-background-300 bg-background-50 text-foreground-600 hover:bg-background-100"><i className="ri-close-line text-lg" /></button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              <StudioBackgroundPanel studioBackground={studioBackground} setStudioBackground={setStudioBackground} />
            </div>
          </aside>
        </div>
      )}

      {exitPrompt && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-foreground-950/70 backdrop-blur-sm px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="exit-title"
            className="w-full max-w-sm rounded-2xl bg-background-50 shadow-2xl p-6"
          >
            <h2 id="exit-title" className="font-heading text-xl font-medium text-foreground-950 mb-2">
              Keep this design?
            </h2>
            <p className="text-sm text-foreground-600 font-label mb-6">
              Your design is saved on this device, so you can come back to this kit and carry on
              where you left off.
            </p>
            <div className="flex flex-col gap-2">
              <Button
                variant="primary"
                className="w-full"
                onClick={() => {
                  setExitPrompt(false);
                  setSelectedTemplate(null);
                }}
              >
                Save &amp; leave
              </Button>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => {
                  discardSaved();
                  setExitPrompt(false);
                  setSelectedTemplate(null);
                }}
              >
                Discard the design
              </Button>
              <button
                type="button"
                onClick={() => setExitPrompt(false)}
                className="w-full py-2 text-sm font-semibold text-foreground-500 hover:text-foreground-800 cursor-pointer"
              >
                Cancel — keep designing
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={`studio-main ${workflowStep.key !== "design" ? "is-order" : ""} flex min-h-0 flex-1 flex-col bg-[radial-gradient(circle_at_48%_42%,rgba(36,45,36,0.32),transparent_38%),linear-gradient(135deg,#10110f_0%,#151610_52%,#10110f_100%)] md:flex-row`}>
                  {workflowStep.key === "design" && (
                    <aside aria-labelledby="uniform-order-setup-title" className="studio-order-setup flex max-h-[45dvh] min-h-0 w-full min-w-0 max-w-none flex-shrink-0 flex-col border-b border-background-300 bg-[#f8f7f2] text-foreground-950 shadow-[0_18px_44px_rgba(0,0,0,.2)] md:max-h-none md:w-[360px] md:min-w-[340px] md:max-w-[380px] md:border-b-0 md:border-r md:shadow-[18px_0_44px_rgba(0,0,0,.2)] xl:w-[380px]">
                      <div className="studio-sheet-heading"><strong>Uniform &amp; order setup</strong><button type="button" aria-label="Close uniform setup" onClick={() => setMobilePanel("")}><i className="ri-close-line" /></button></div>
                      <header className="flex flex-shrink-0 items-center gap-2.5 border-b border-background-200 bg-white px-3 py-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-700 text-sm text-white"><i className="ri-shirt-line" /></span>
                        <span className="min-w-0"><h2 id="uniform-order-setup-title" aria-label="Uniform &amp; order setup" className="font-heading text-[15px] font-semibold leading-tight">Uniform &amp; Order Setup</h2><p className="truncate text-[8px] text-foreground-500">Choose your category, fit and uniform details</p></span>
                      </header>
                      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2">{categoryRequiredPanel}{uniformSetupPanel}</div>
                      <footer className="flex-shrink-0 border-t border-background-200 bg-white p-2 shadow-[0_-10px_28px_rgba(31,43,35,.08)]">
                        <button
                          type="button"
                          onClick={continueWorkflow}
                          title={designContinueTitle}
                          aria-label="Continue to Team roster"
                          className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-white shadow-[0_10px_24px_rgba(0,116,73,.22)] transition hover:bg-primary-500"
                        >
                          Continue to Team Roster <i className="ri-arrow-right-line text-base" aria-hidden="true" />
                        </button>
                      </footer>
                    </aside>
                  )}
                  {/* Canvas */}
                  <div data-testid="studio-canvas" className={`studio-canvas flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-hidden ${(activeTool === "ai" || workflowStep.key === "category") ? "gap-0 px-0 py-0" : "gap-3 px-4 py-3 md:px-6 xl:px-10"}`}>
                    {showingAIConcept ? (
                      <div className="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden">
                        <div
                          ref={aiConceptViewportRef}
                          className="studio-ai-viewport relative inline-flex max-h-full max-w-full cursor-grab overflow-hidden rounded-2xl border border-white/10 bg-[#f5f0e7] shadow-[0_26px_70px_rgba(0,0,0,.34)] outline-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-primary-400"
                          data-testid="protected-design-preview"
                          data-protected-design-preview="true"
                          role="group"
                          tabIndex={0}
                          aria-label="Interactive AI uniform concept. Drag to pan, use the mouse wheel or toolbar to zoom, and use arrow keys to move the design."
                          onWheel={(event) => {
                            event.preventDefault();
                            setClampedZoom((value) => value + (event.deltaY < 0 ? 0.15 : -0.15));
                          }}
                          onKeyDown={(event) => {
                            const step = event.shiftKey ? 40 : 16;
                            const movement = {
                              ArrowLeft: { x: -step, y: 0 },
                              ArrowRight: { x: step, y: 0 },
                              ArrowUp: { x: 0, y: -step },
                              ArrowDown: { x: 0, y: step },
                            }[event.key];
                            if (!movement) return;
                            event.preventDefault();
                            setAiConceptPan((current) => ({ x: current.x + movement.x, y: current.y + movement.y }));
                          }}
                          onDoubleClick={resetAIConceptView}
                          onContextMenu={(event) => event.preventDefault()}
                          onPointerDown={(event) => {
                            if (event.button !== 0) return;
                            // touch-action handles mobile gestures; canceling
                            // touch pointerdown can swallow the next toolbar tap.
                            if (event.pointerType !== "touch") event.preventDefault();
                            event.currentTarget.setPointerCapture(event.pointerId);
                            aiPointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
                            if (aiPointersRef.current.size === 2) {
                              const [a, b] = [...aiPointersRef.current.values()];
                              aiPinchRef.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), zoom };
                              aiConceptDragRef.current = null;
                              return;
                            }
                            aiConceptDragRef.current = {
                              pointerId: event.pointerId,
                              startX: event.clientX,
                              startY: event.clientY,
                              panX: aiConceptPan.x,
                              panY: aiConceptPan.y,
                            };
                          }}
                          onPointerMove={(event) => {
                            if (aiPointersRef.current.has(event.pointerId)) aiPointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
                            if (aiPinchRef.current && aiPointersRef.current.size === 2) {
                              const [a, b] = [...aiPointersRef.current.values()];
                              if (aiPinchRef.current.distance) setClampedZoom(aiPinchRef.current.zoom * Math.hypot(a.x - b.x, a.y - b.y) / aiPinchRef.current.distance);
                              return;
                            }
                            const drag = aiConceptDragRef.current;
                            if (!drag || drag.pointerId !== event.pointerId) return;
                            setAiConceptPan({
                              x: drag.panX + event.clientX - drag.startX,
                              y: drag.panY + event.clientY - drag.startY,
                            });
                          }}
                          onPointerUp={(event) => {
                            aiPointersRef.current.delete(event.pointerId);
                            if (aiPointersRef.current.size < 2) aiPinchRef.current = null;
                            if (aiConceptDragRef.current?.pointerId !== event.pointerId) return;
                            aiConceptDragRef.current = null;
                            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                              event.currentTarget.releasePointerCapture(event.pointerId);
                            }
                          }}
                          onPointerCancel={() => { aiConceptDragRef.current = null; aiPointersRef.current.clear(); aiPinchRef.current = null; }}
                          style={{ touchAction: "none", backgroundColor: aiConceptBackground }}
                        >
                          {aiComparisonPlan?.conceptImage?.src ? (
                            <div className="relative z-10 grid max-h-full max-w-full grid-cols-2 gap-px bg-foreground-900 p-px">
                              <figure className="relative min-w-0 bg-[#f5f0e7]" style={{ backgroundColor: aiComparisonBackgrounds.previous }}>
                                <img src={aiComparisonPlan.conceptImage.src} alt="Previous AI-generated uniform version" draggable="false" className="block max-h-full w-full select-none object-contain" onLoad={(event) => setAiComparisonBackgrounds((current) => ({ ...current, previous: sampleImageEdgeColor(event.currentTarget) }))} />
                                <figcaption className="absolute left-3 top-3 rounded-full bg-foreground-950/75 px-3 py-1 text-[9px] font-bold text-white">Previous</figcaption>
                              </figure>
                              <figure className="relative min-w-0 bg-[#f5f0e7]" style={{ backgroundColor: aiComparisonBackgrounds.current }}>
                                <img src={aiWorkspaceConcept.src} alt="Current AI-generated uniform version" draggable="false" className="block max-h-full w-full select-none object-contain" onLoad={(event) => setAiComparisonBackgrounds((current) => ({ ...current, current: sampleImageEdgeColor(event.currentTarget) }))} />
                                <figcaption className="absolute left-3 top-3 rounded-full bg-primary-800/85 px-3 py-1 text-[9px] font-bold text-white">Current</figcaption>
                              </figure>
                            </div>
                          ) : (
                            <img
                              key={previewImageAttempt}
                              src={aiWorkspaceConcept.src}
                              alt={`${aiUniformPlan?.name || aiWorkspaceConcept?.name || "AI generated"} complete front, side and back uniform concept`}
                              draggable="false"
                              className="studio-canvas-image relative z-10 block max-h-full max-w-full select-none object-contain will-change-transform"
                              onLoad={(event) => { setPreviewImageFailed(false); setAiConceptBackground(sampleImageEdgeColor(event.currentTarget)); }}
                              onError={() => setPreviewImageFailed(true)}
                              style={{
                                transform: `translate3d(${aiConceptPan.x}px, ${aiConceptPan.y}px, 0) scale(${zoom})`,
                                transformOrigin: "center",
                              }}
                            />
                          )}
                          {previewImageFailed && <div role="alert" className="absolute inset-x-4 top-16 z-30 rounded-xl bg-white p-4 text-center text-sm text-foreground-950" onPointerDown={(event) => event.stopPropagation()}><p>The saved preview could not be loaded.</p><button type="button" className="mt-2 rounded-lg bg-primary-700 px-4 py-2 font-bold text-white" onClick={() => { setPreviewImageFailed(false); setPreviewImageAttempt((value) => value + 1); }}>Retry preview</button></div>}
                          <div data-testid="protected-design-watermark" aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
                            {["12%", "48%", "84%"].map((top) => (
                              <span key={top} className="absolute left-1/2 -translate-x-1/2 -rotate-[18deg] whitespace-nowrap text-[clamp(11px,1.5vw,22px)] font-black uppercase tracking-[0.32em] text-foreground-950/[0.12]" style={{ top }}>
                                Connect767 Protected Preview
                              </span>
                            ))}
                          </div>
                          {captureShieldActive && (
                            <div data-testid="capture-shield" role="status" className="absolute inset-0 z-50 grid place-items-center bg-foreground-950/95 p-6 text-center text-white backdrop-blur-2xl">
                              <span><i className="ri-shield-keyhole-line text-4xl text-primary-300" aria-hidden="true" /><strong className="mt-3 block font-heading text-xl">Protected Design Preview</strong><span className="mt-2 block max-w-sm text-xs leading-relaxed text-white/65">Screen capture, copying and printing are disabled for unpaid design previews.</span></span>
                            </div>
                          )}
                          <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-foreground-950/75 px-4 py-2 text-center text-[10px] text-white/80 backdrop-blur">
                            {aiComparisonPlan ? "Comparing previous and current AI previews" : compact ? "Drag to pan · pinch to zoom · use Fit to reset" : "Drag to pan · scroll to zoom · double-click to fit"}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden" style={{ backgroundColor: normalizeStudioBackground(studioBackground) }}>
                        <div className="relative flex min-h-0 flex-1">
                          <ProductionViewport ref={productionViewportRef} label="Uniform design viewport" zoom={zoom} onZoomChange={setClampedZoom} panMode contentClassName="studio-foundation-content">
                            <div className="studio-foundation" data-testid="uniform-foundation" aria-label="AI-generated uniform example">
                              <AIUniformSample sport={activeSport} highResolution={!compact || zoom > 1.25} backgroundColor={normalizeStudioBackground(studioBackground)} />
                            </div>
                          </ProductionViewport>
                        </div>
                        <div data-testid="ai-workspace-empty-caption" className="studio-foundation-caption shrink-0 px-3 py-2 text-center text-[11px] text-foreground-700"><h2 className="font-semibold">Your Design Will Appear Here</h2></div>
                      </div>
                    )}

                  </div>

              {/* Docked fields panel */}
              <aside className={`studio-fields-panel ${workflowStep.key !== "design" ? "is-order" : ""} hidden w-full flex-shrink-0 flex-col overflow-hidden border-l border-black/10 bg-[#f7f5ef] md:flex ${(activeTool === "ai" || workflowStep.key === "category") ? "md:w-[340px] md:max-w-[340px] lg:w-[380px] lg:max-w-[380px] 2xl:w-[410px] 2xl:max-w-[410px]" : "max-w-[420px]"}`} aria-label={(activeTool === "ai" || workflowStep.key === "category") ? "AI prompt chat" : undefined}>
                <div className="studio-sheet-heading"><strong>{activeTool === "ai" ? "AI designer" : activeToolConfig?.label}</strong><button type="button" aria-label="Minimize design panel" onClick={() => setMobilePanel("")}><i className="ri-arrow-down-s-line" /></button></div>
                {activeTool === "ai" && workflowStep.key === "design" && (
                  <div className="ai-panel-toolbar flex flex-shrink-0 items-center justify-start border-b border-background-200 bg-white px-3 py-2">
                    <div ref={setAiPanelToolbarTarget} className="relative shrink-0" aria-label="AI prompt tools" />
                  </div>
                )}
                {activeTool !== "ai" && workflowStep.key !== "category" && <div className={`flex-shrink-0 border-b border-black/[0.07] bg-[#f7f5ef]/95 backdrop-blur-xl ${activeTool === "design" ? "px-4 py-3" : "px-5 py-4"}`}>
                  <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-primary-700">Step {workflowStep.step} · {workflowStep.label}</p>
                  <div className="mt-1 flex items-center justify-between gap-3">
                    <h2 className="font-heading text-lg font-medium text-foreground-950">{activeToolConfig?.label || workflowStep.label}</h2>
                  </div>
                  <p className="mt-1 text-xs text-foreground-500">{activeToolConfig?.hint || workflowStep.description}</p>
                </div>}
                <div className={`min-h-0 flex-1 ${(activeTool === "ai" || workflowStep.key === "category") ? "flex flex-col overflow-hidden" : "overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"} ${(activeTool === "ai" || workflowStep.key === "category") ? "" : activeTool === "design" ? "p-3 pb-20" : "p-5 pb-24"}`}>
                <div className="min-h-0 flex-1 flex-col" style={{ display: activeTool === "ai" ? "flex" : "none" }}>
                  <AIArtworkPanel
                    draftStorage={storage}
                    allowFileActions={false}
                    key={designPromptSessionKey}
                    sport={sports.find((item) => item.slug === activeSport)?.label || "Team sport"}
                    templateName={template?.name}
                    templateDescription={template?.description}
                    templateImage={template?.image}
                    colors={colors}
                    collar={collar}
                    sleeve={sleeve}
                    collarOptions={sportConfig.collarOptions}
                    sleeveOptions={sportConfig.sleeveOptions}
                    currentPatternKey={currentAiPatternKey}
                    uniformPlan={aiUniformPlan}
                    onUniformPlanChange={handleAIUniformPlanChange}
                    onReferenceChange={(reference) => setHasUploadedReference(Boolean(reference))}
                    onModeChange={setAiDesignerMode}
                    onGeneratingChange={handleAIGeneratingChange}
                    aiVersions={aiVersions}
                    onRestoreAIVersion={restoreAIVersion}
                    onCompareVersions={setAiComparisonPlan}
                    comparisonActive={Boolean(aiComparisonPlan)}
                    onOpenBackgroundRemoval={() => setActiveTool("remove-bg")}
                    onSecurityContextChange={setDesignSecurityContext}
                    onCompleteOrder={continueWorkflow}
                    toolbarTarget={aiPanelToolbarTarget}
                    hasExistingArtwork={layers.some(
                      (layer) => ["text", "logo", "clipart"].includes(layer.type) && !layer.source?.startsWith("ai-uniform"),
                    )}
                  />
                </div>
                {activeTool === "remove-bg" && <BackgroundRemovalPanel canDownload={designSecurityContext?.authenticated === true && designSecurityContext?.downloadUnlocked === true} />}
                {activeTool === "roster" && (
                  <RosterTool
                    activeSport={activeSport}
                    minimumKits={minimumKits}
                    fitType={fitType}
                    mixedSleeves={sleeve === "Mixed"}
                    setRoster={setRoster}
                    bottomLabel={sportConfig.bottomLabel}
                    hasSocks={sportConfig.hasSocks}
                    sleeveOptions={sportConfig.sleeveOptions}
                    rosterEntry={rosterEntry}
                    hasRosterDraft={hasRosterDraft}
                    setRosterEntry={setRosterEntry}
                    roster={roster}
                    addToRoster={addToRoster}
                    importRosterCsv={importRosterCsv}
                    removeFromRoster={removeFromRoster}
                    socksQuantity={socksQuantity}
                    setSocksQuantity={setSockQuantityOverride}
                    requiredSocksQuantity={requiredSocksQuantity}
                    socksQuantityValid={socksQuantityValid}
                    validationAttempted={rosterValidationAttempted}
                    fanJerseyAdded={fanJerseyAdded}
                    setFanJerseyAdded={setFanJerseyAdded}
                    supporterJerseys={supporterJerseys}
                    setSupporterJerseys={setSupporterJerseys}
                  />
                )}
                {activeTool === "review" && (
                  <ReviewOrderTool
                    template={template}
                    activeSport={activeSport}
                    collar={collar}
                    sleeve={sleeve}
                    kitType={kitType}
                    logoApplication={logoApplication}
                    layers={layers}
                    roster={roster}
                    contact={contact}
                    setContact={setContact}
                    shipping={shipping}
                    setShipping={setShipping}
                    orderPayload={buildUniformPayload(null)}
                    capturePreview={capturePreview}
                    unitPrice={unitPrice}
                    fanJerseyAdded={fanJerseyAdded}
                    supporterJerseys={supporterJerseys}
                    onRequestQuote={handleRequestQuote}
                    returnPath={reviewReturnPath}
                    submitting={submittingQuote}
                    error={quoteError}
                    onEditStep={(tool) => setActiveTool(tool)}
                    savedOrderDesigns={orderDesigns}
                    editingOrderDesignId={editingOrderDesignId}
                    combineOrderDesigns={combinedOrderDesigns}
                    onSaveOrderDesign={saveCurrentOrderDesign}
                    onAddAnotherDesign={startAnotherOrderDesign}
                    onEditOrderDesign={editSavedOrderDesign}
                    onRemoveOrderDesign={removeSavedOrderDesign}
                  />
                )}
                </div>
              </aside>
      </div>

      {workflowStep.key !== "design" && <div className={`studio-order-footer flex flex-shrink-0 items-center gap-3 border-t border-white/[0.07] bg-[#0c0d0b]/95 px-4 py-2.5 pb-[max(.625rem,env(safe-area-inset-bottom))] sm:px-6 ${workflowStep.key === "design" ? "justify-center" : "justify-between"}`}>
        {workflowStep.key !== "design" && <button
          type="button"
          onClick={backWorkflow}
          className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-background-50/65 transition hover:bg-white/[0.06] hover:text-background-50 cursor-pointer"
        >
          <i className="ri-arrow-left-line" />
          {studioWorkflow[workflowIndex - 1].label}
        </button>}
        <div className="hidden text-center md:block">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-background-50/35">
            Step {workflowStep.step} of {studioWorkflow.length}
          </p>
          <p className="text-xs font-semibold text-background-50/65">{workflowStep.label}</p>
        </div>
        {workflowStep.key === "design" ? null : workflowIndex < studioWorkflow.length - 1 ? (
          <button
            type="button"
            onClick={continueWorkflow}
            title={studioWorkflow[workflowIndex + 1].step > 1 ? designContinueTitle : undefined}
            className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-white shadow-[0_10px_24px_rgba(0,116,73,0.22)] transition hover:bg-primary-500 cursor-pointer"
          >
            Continue to {studioWorkflow[workflowIndex + 1].label}
            <i className="ri-arrow-right-line" />
          </button>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-xl bg-white/[0.05] px-4 py-2.5 text-xs font-semibold text-background-50/60">
            <i className="ri-shield-check-line text-primary-400" /> Secure order request
          </span>
        )}
      </div>}
      {compact && workflowStep.key === "design" && <MobileStudioNavigation panel={mobilePanel} onPanelChange={(panel) => { setActiveTool("ai"); setMobilePanel(panel); }} onPreview={() => setMobilePanel("")} onOrder={continueWorkflow} />}
    </div>
  );
}

function SupporterJerseySelector({
  activeSport,
  fanJerseyAdded,
  setFanJerseyAdded,
  supporterJerseys,
  setSupporterJerseys,
}) {
  const categoryPricing = uniformPricingFor(activeSport);
  const supporterCount = fanJerseyAdded ? supporterJerseyCount(supporterJerseys) : 0;
  const supporterLongSleeveCount = fanJerseyAdded ? supporterJerseyLongSleeveCount(supporterJerseys) : 0;
  const supporterBaseTotal = supporterCount * categoryPricing.shirtPrice;
  const supporterLongSleeveTotal = supporterLongSleeveCount * ADD_ON_PRICES.sleeveLong;
  const supporterTotal = supporterBaseTotal + supporterLongSleeveTotal;

  return (
    <section className="mb-4 rounded-xl border border-background-300 bg-background-100/55 p-3.5" aria-labelledby="supporter-jerseys-heading">
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 rounded border-background-300"
          checked={fanJerseyAdded}
          onChange={(event) => setFanJerseyAdded(event.target.checked)}
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span id="supporter-jerseys-heading" className="text-sm font-semibold text-foreground-900">Add Fan/Supporter Jerseys</span>
            <span className="rounded-full bg-primary-100 px-2 py-0.5 text-[10px] font-bold text-primary-800">
              {categoryPricing.shirtLabel} · ${categoryPricing.shirtPrice.toFixed(2)} each
            </span>
          </span>
          <span className="mt-0.5 block text-[11px] font-label text-foreground-500">
            Same team design without player numbers. Long sleeves +${ADD_ON_PRICES.sleeveLong.toFixed(2)} each.
          </span>
        </span>
      </label>

      {fanJerseyAdded && (
        <div className="mt-3 border-t border-background-300/80 pt-3">
          <div className="space-y-2">
            {supporterJerseys.map((jersey, index) => (
              <div key={`${jersey.size}-${index}`} className="relative rounded-lg border border-background-300/80 bg-background-50/70 p-2.5 pr-10">
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_72px] items-end gap-2">
                  <label className="min-w-0">
                    <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-foreground-500">Size</span>
                    <Select
                      aria-label={`Supporter jersey size ${index + 1}`}
                      value={jersey.size}
                      onChange={(event) => setSupporterJerseys((current) => current.map((row, rowIndex) => (
                        rowIndex === index ? { ...row, size: event.target.value } : row
                      )))}
                    >
                      {shirtSizeOptions.map((size) => (
                        <option
                          key={size}
                          value={size}
                          disabled={supporterJerseys.some((row, rowIndex) => rowIndex !== index && row.size === size)}
                        >
                          {size}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className="min-w-0">
                    <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-foreground-500">Sleeve</span>
                    <Select
                      aria-label={`Supporter jersey sleeve ${index + 1}`}
                      value={jersey.sleeve === "Long" ? "Long" : "Short"}
                      onChange={(event) => setSupporterJerseys((current) => current.map((row, rowIndex) => (
                        rowIndex === index ? { ...row, sleeve: event.target.value } : row
                      )))}
                    >
                      <option value="Short">Short</option>
                      <option value="Long">Long</option>
                    </Select>
                  </label>
                  <label className="min-w-0">
                    <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-foreground-500">Qty</span>
                    <Input
                      type="number"
                      min="1"
                      max="99"
                      aria-label={`Supporter jersey quantity ${index + 1}`}
                      value={jersey.quantity}
                      onChange={(event) => setSupporterJerseys((current) => current.map((row, rowIndex) => (
                        rowIndex === index ? { ...row, quantity: event.target.value } : row
                      )))}
                    />
                  </label>
                </div>
                <button
                  type="button"
                  aria-label={`Remove supporter jersey size ${jersey.size}`}
                  disabled={supporterJerseys.length === 1}
                  onClick={() => setSupporterJerseys((current) => current.filter((_, rowIndex) => rowIndex !== index))}
                  className="absolute right-1.5 top-6 flex h-9 w-8 items-center justify-center rounded-lg text-foreground-400 transition hover:bg-accent-50 hover:text-accent-600 disabled:cursor-not-allowed disabled:opacity-25"
                >
                  <i className="ri-delete-bin-line" />
                </button>
              </div>
            ))}
          </div>
          {supporterJerseys.length < shirtSizeOptions.length && (
            <button
              type="button"
              onClick={() => {
                const nextSize = shirtSizeOptions.find((size) => !supporterJerseys.some((row) => row.size === size));
                setSupporterJerseys((current) => [...current, { size: nextSize || "M", sleeve: "Short", quantity: 1 }]);
              }}
              className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-semibold text-primary-700 hover:text-primary-900"
            >
              <i className="ri-add-line" /> Add another size
            </button>
          )}
          <div className="mt-3 flex items-center justify-between border-t border-background-300/80 pt-3 text-xs font-semibold text-foreground-800">
            <span>{supporterCount} supporter jersey{supporterCount === 1 ? "" : "s"}</span>
            <span>${supporterTotal.toFixed(2)}</span>
          </div>
          {supporterLongSleeveCount > 0 && (
            <div className="mt-1 flex items-center justify-between text-[11px] font-semibold text-foreground-500">
              <span>{supporterLongSleeveCount} long-sleeve upgrade{supporterLongSleeveCount === 1 ? "" : "s"}</span>
              <span>+${supporterLongSleeveTotal.toFixed(2)}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function RosterTool({
  activeSport = "soccer",
  minimumKits = 1,
  fitType = "",
  mixedSleeves = false,
  setRoster,
  bottomLabel = "Shorts",
  hasSocks = false,
  sleeveOptions = [],
  rosterEntry,
  hasRosterDraft,
  setRosterEntry,
  roster,
  addToRoster,
  importRosterCsv,
  removeFromRoster,
  socksQuantity = 0,
  setSocksQuantity,
  requiredSocksQuantity = 0,
  socksQuantityValid = true,
  validationAttempted = false,
  fanJerseyAdded,
  setFanJerseyAdded,
  supporterJerseys,
  setSupporterJerseys,
}) {
  const unitCount = rosterUnitCount(roster);
  const [showSizeGuide, setShowSizeGuide] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [addAttempted, setAddAttempted] = useState(false);
  const rosterFileRef = useRef(null);
  const hasName = Boolean(rosterEntry.name.trim());
  const hasValidQuantity = validRosterEntryQuantity(rosterEntry.quantity);
  const showRosterGuidance = validationAttempted && (unitCount < minimumKits || hasRosterDraft);
  const showNameError = (addAttempted || showRosterGuidance) && !hasName;
  const showQuantityError = (addAttempted || showRosterGuidance) && !hasValidQuantity;
  const needsAddPlayer = showRosterGuidance && hasName && hasValidQuantity;

  const handleAddPlayer = () => {
    if (!hasName || !hasValidQuantity) {
      setAddAttempted(true);
      focusStudioRosterControl(hasName ? "quantity" : "name");
      return;
    }
    addToRoster();
    setAddAttempted(false);
  };

  const handleRosterFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const count = importRosterCsv(await file.text());
      setImportMessage(`${count} player${count === 1 ? "" : "s"} imported.`);
    } catch (err) {
      setImportMessage(err.message || "That roster could not be imported.");
    } finally {
      event.target.value = "";
    }
  };

  const downloadRosterTemplate = () => {
    const headers = [
      "Name",
      "Jersey Number",
      "Shirt Size",
      `${bottomLabel} Size`,
      "Sleeve Preference",
      "Quantity",
      "Notes",
    ];
    const example = ["Alex James", "10", "M", "M", "Short", "1", "Captain"];
    const blob = new Blob([[headers, example].map((row) => row.map((cell) => `"${cell}"`).join(",")).join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "connect767-team-roster-template.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between rounded-lg bg-primary-50 px-3 py-2 text-[11px] font-label text-primary-800">
        <span className="font-semibold capitalize">Fit type: {fitType}</span>
        <span>Sizes follow the Step 2 fit selection</span>
      </div>

      <div id="roster-minimum-status" role="status" className={`mb-4 rounded-xl border px-3 py-2.5 ${unitCount >= minimumKits ? "border-primary-200 bg-primary-50" : validationAttempted ? "border-accent-400 bg-accent-50 ring-2 ring-accent-200" : "border-background-300 bg-background-100/60"}`}>
        <div className="flex items-center gap-2.5">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${unitCount >= minimumKits ? "bg-primary-600 text-white" : "bg-background-200 text-foreground-400"}`}>
            <i className={unitCount >= minimumKits ? "ri-check-line" : "ri-team-line"} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground-900">
              {minimumKits} full-kit minimum · {unitCount} added
            </p>
            <p className="text-[10px] font-label text-foreground-500">
              {unitCount >= minimumKits ? "Minimum met. Continue to Review & Quote to confirm your order." : `Add ${minimumKits - unitCount} more full kit${minimumKits - unitCount === 1 ? "" : "s"}. Extra shirts do not count.`}
            </p>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between mb-4">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">
          Team Roster <RequiredIndicator />
        </h3>
        <button
          type="button"
          onClick={() => setShowSizeGuide((s) => !s)}
          className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:text-primary-800 cursor-pointer"
        >
          <i className="ri-ruler-2-line" />
          Size guide
        </button>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2">
        <input
          ref={rosterFileRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={handleRosterFile}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          icon="ri-file-upload-line"
          iconPosition="left"
          onClick={() => rosterFileRef.current?.click()}
          className="w-full min-w-0"
        >
          Import CSV
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          icon="ri-download-line"
          iconPosition="left"
          onClick={downloadRosterTemplate}
          className="w-full min-w-0 border-accent-400 bg-accent-50 font-bold text-accent-700 hover:border-accent-500 hover:bg-accent-100"
        >
          Download CSV Template
        </Button>
      </div>
      {importMessage && (
        <p className="text-[11px] font-label text-primary-700 mb-4" role="status">
          {importMessage}
        </p>
      )}

      {showSizeGuide && (
        <div className="mb-4 overflow-x-auto rounded-xl border border-background-200/70">
          <table className="w-full min-w-[30rem] text-xs font-label">
            <thead>
              <tr className="bg-background-100/70 text-foreground-500">
                <th className="text-left px-3 py-2 font-semibold">Size</th>
                <th className="text-left px-3 py-2 font-semibold">Chest (in)</th>
                <th className="text-left px-3 py-2 font-semibold">Waist (in)</th>
                <th className="text-left px-3 py-2 font-semibold">Height (in)</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["XS", "32–34", "26–28", "62–65"],
                ["S", "35–37", "29–31", "65–68"],
                ["M", "38–40", "32–34", "68–70"],
                ["L", "41–43", "35–37", "70–72"],
                ["XL", "44–46", "38–40", "72–74"],
                ["2XL", "47–50", "41–44", "74–76"],
                ["3XL", "51–54", "45–48", "76–78"],
              ].map((row, i) => (
                <tr key={row[0]} className={i % 2 ? "bg-background-50" : "bg-background-100/30"}>
                  {row.map((cell, j) => (
                    <td key={j} className="px-3 py-1.5 text-foreground-700">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div id="roster-entry-form" data-validation-highlight={showRosterGuidance ? "true" : undefined} className={`mb-4 space-y-3 rounded-xl border transition ${showRosterGuidance ? "border-accent-400 bg-accent-50/60 p-3 ring-2 ring-accent-200" : "border-transparent p-0"}`}>
        {showRosterGuidance && (needsAddPlayer || unitCount < minimumKits) && (
          <p id="roster-entry-guidance" role="alert" className="text-[11px] font-semibold text-accent-800">
            {needsAddPlayer
              ? "Click Add player to include this row in the team total."
              : `Add player details until the ${minimumKits}-kit minimum is reached.`}
          </p>
        )}
        <Input
          placeholder="Name"
          aria-label="Name"
          data-studio-roster-control="name"
          error={showNameError}
          aria-describedby={showNameError ? "roster-name-error" : undefined}
          required
          value={rosterEntry.name}
          onChange={(e) => setRosterEntry((r) => ({ ...r, name: e.target.value }))}
        />
        {showNameError && (
          <p id="roster-name-error" role="alert" className="-mt-1 text-[11px] font-label text-accent-700">
            Enter the player's name before adding this roster row.
          </p>
        )}
        <Input
          placeholder="Jersey #"
          aria-label="Jersey number"
          value={rosterEntry.number}
          onChange={(e) => setRosterEntry((r) => ({ ...r, number: e.target.value }))}
        />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <span className="text-[11px] font-label text-foreground-500 block mb-1">Shirt Size</span>
            <Select
              aria-label="Shirt Size"
              value={rosterEntry.shirtSize}
              onChange={(e) => setRosterEntry((r) => ({ ...r, shirtSize: e.target.value }))}
            >
              {shirtSizeOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <span className="text-[11px] font-label text-foreground-500 block mb-1">
              {bottomLabel === "Shorts" ? "Short Size" : `${bottomLabel} Size`}
            </span>
            <Select
              aria-label={bottomLabel === "Shorts" ? "Short Size" : `${bottomLabel} Size`}
              value={rosterEntry.shortSize}
              onChange={(e) => setRosterEntry((r) => ({ ...r, shortSize: e.target.value }))}
            >
              {shortSizeOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div>
          <span className="text-[11px] font-label text-foreground-500 block mb-1">Quantity</span>
          <Input
            type="number"
            aria-label="Player quantity"
            data-studio-roster-control="quantity"
            error={showQuantityError}
            aria-describedby={showQuantityError ? "roster-quantity-error" : undefined}
            required
            min="1"
            max="99"
            value={rosterEntry.quantity}
            onChange={(e) => setRosterEntry((r) => ({ ...r, quantity: e.target.value }))}
          />
          {showQuantityError && <p id="roster-quantity-error" role="alert" className="mt-1 text-[11px] font-semibold text-red-700">{rosterQuantityHint}</p>}
        </div>
        {mixedSleeves && sleeveOptions?.length > 0 && (
          <div>
            <span className="text-[11px] font-label text-foreground-500 block mb-1">
              Player sleeve length
            </span>
            <div className="flex items-center gap-2">
              <Select
                aria-label="Sleeve length"
                value={rosterEntry.sleevePreference}
                onChange={(e) => setRosterEntry((r) => ({ ...r, sleevePreference: e.target.value }))}
              >
                <option value="Short">Short — included</option>
                <option value="Long">Long</option>
              </Select>
              {rosterEntry.sleevePreference === "Long" && (
                <span className="shrink-0 rounded-full bg-accent-50 px-2.5 py-1 text-[10px] font-bold text-accent-700">
                  +${ADD_ON_PRICES.sleeveLong.toFixed(2)} per kit
                </span>
              )}
            </div>
          </div>
        )}
        <Textarea
          rows={2}
          placeholder="Player notes (optional)"
          aria-label="Player notes"
          value={rosterEntry.notes}
          onChange={(e) => setRosterEntry((r) => ({ ...r, notes: e.target.value }))}
        />
      </div>
      <Button
        type="button"
        variant="outline"
        onClick={handleAddPlayer}
        icon="ri-add-line"
        iconPosition="left"
        data-studio-roster-control="add"
        data-validation-highlight={needsAddPlayer ? "true" : undefined}
        aria-describedby={needsAddPlayer ? "roster-entry-guidance" : undefined}
        className={`w-full mb-4 ${needsAddPlayer ? "bg-accent-50 font-bold ring-2 ring-accent-400 ring-offset-2 hover:bg-accent-100" : ""}`}
      >
        Add player
      </Button>

      {roster.length > 0 && (
        <div className="space-y-2 mb-4 max-h-64 overflow-y-auto">
          {roster.map((entry) => (
            <div
              key={entry.id}
              className="flex items-center justify-between text-xs bg-background-100/60 rounded-lg px-3 py-2 border border-background-200/70"
            >
              <span className="text-foreground-800">
                <span className="font-semibold">{entry.name}</span>{" "}
                {entry.number && <span className="text-foreground-500">#{entry.number}</span>}{" "}
                <span className="text-foreground-400 font-label">
                  · shirt {entry.shirtSize} / {bottomLabel.toLowerCase()} {entry.shortSize}
                </span>
                {entry.quantity > 1 && (
                  <span className="text-primary-700 font-semibold"> · qty {entry.quantity}</span>
                )}
                {mixedSleeves && entry.sleevePreference && (
                  <span className="block text-foreground-400 font-label mt-0.5">
                    {entry.sleevePreference} sleeve
                  </span>
                )}
              </span>
              {mixedSleeves && <div className="mx-2 flex min-w-0 items-center gap-1.5">
                <select aria-label={`Sleeve length for ${entry.name}`} value={entry.sleevePreference === "Long" ? "Long" : "Short"} onChange={(event) => setRoster((current) => current.map((row) => row.id === entry.id ? { ...row, sleevePreference: event.target.value } : row))} className="min-w-0 rounded border border-background-300 bg-background-50 p-2 text-xs text-foreground-900">
                  <option value="Short">Short — included</option>
                  <option value="Long">Long</option>
                </select>
                {entry.sleevePreference === "Long" && <span className="shrink-0 rounded-full bg-accent-50 px-2 py-1 text-[9px] font-bold text-accent-700">+${ADD_ON_PRICES.sleeveLong.toFixed(2)}/kit</span>}
              </div>}
              <button
                type="button"
                onClick={() => removeFromRoster(entry.id)}
                aria-label={`Remove ${entry.name}`}
                className="text-foreground-400 hover:text-accent-500 cursor-pointer"
              >
                <i className="ri-close-line" />
              </button>
            </div>
          ))}
        </div>
      )}

      {hasSocks && (
        <div className={`mb-4 rounded-xl border px-4 py-3 ${socksQuantityValid ? "border-background-200/70 bg-background-100/50" : "border-accent-300 bg-accent-50"}`}>
          <div className="flex items-center justify-between gap-4">
            <span>
              <span className="flex items-center gap-2 text-sm font-semibold text-foreground-900">Socks <RequiredIndicator /></span>
              <span className="block text-[10px] font-label text-foreground-500">One per full kit · required quantity {requiredSocksQuantity}</span>
            </span>
            <label className="flex items-center gap-2 text-xs font-label text-foreground-500">
              Qnty
              <Input
                type="number"
                min={requiredSocksQuantity}
                max={requiredSocksQuantity}
                required
                aria-label="Socks quantity"
                data-studio-roster-control="socks"
                aria-invalid={!socksQuantityValid}
                aria-describedby={!socksQuantityValid ? "socks-quantity-warning" : undefined}
                value={socksQuantity}
                onChange={(event) => setSocksQuantity?.(Math.max(0, Number.parseInt(event.target.value, 10) || 0))}
                className="w-24"
              />
            </label>
          </div>
          {!socksQuantityValid && (
            <p id="socks-quantity-warning" role="alert" className="mt-2 text-[11px] font-semibold text-accent-800">
              Socks quantity must be {requiredSocksQuantity} to match the full-kit order.
            </p>
          )}
        </div>
      )}

      <SupporterJerseySelector
        activeSport={activeSport}
        fanJerseyAdded={fanJerseyAdded}
        setFanJerseyAdded={setFanJerseyAdded}
        supporterJerseys={supporterJerseys}
        setSupporterJerseys={setSupporterJerseys}
      />

    </div>
  );
}

export function ReviewOrderTool({
  template,
  activeSport,
  collar,
  sleeve,
  kitType,
  logoApplication,
  layers,
  roster,
  contact,
  setContact,
  shipping,
  setShipping,
  orderPayload,
  capturePreview,
  unitPrice,
  fanJerseyAdded,
  supporterJerseys,
  onRequestQuote,
  returnPath = "/uniforms?step=review",
  submitting,
  error,
  onEditStep,
  onView3d,
  savedOrderDesigns = [],
  editingOrderDesignId = "",
  combineOrderDesigns,
  onSaveOrderDesign,
  onAddAnotherDesign,
  onEditOrderDesign,
  onRemoveOrderDesign,
}) {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const accountToken = isAuthenticated ? getStoredToken() : null;
  const signInHref = authRedirectHref("login", returnPath, { buyer: true });
  const categoryPricing = uniformPricingFor(activeSport);
  const unitCount = rosterUnitCount(roster);
  const sleeveSurcharge = mixedSleeveSurcharge(sleeve, roster);
  const minimumKits = minimumFullKitsFor(activeSport);
  const minimumKitsMet = unitCount >= minimumKits;
  const kitAddOns = kitAddOnBreakdown({
    sleeve,
    collar,
    insideCollarMessage: orderPayload.insideCollarMessage,
    logoApplication,
    unitCount,
    roster,
  });
  const kitAddOnsTotal = kitAddOns.reduce((total, item) => total + item.total, 0);
  const baseKitsTotal = categoryPricing.fullPrice * unitCount;
  const kitsTotal = baseKitsTotal + kitAddOnsTotal;
  const supporterCount = fanJerseyAdded ? supporterJerseyCount(supporterJerseys) : 0;
  const supporterLongSleeveCount = fanJerseyAdded ? supporterJerseyLongSleeveCount(supporterJerseys) : 0;
  const supporterBaseTotal = supporterCount * categoryPricing.shirtPrice;
  const supporterLongSleeveTotal = supporterLongSleeveCount * ADD_ON_PRICES.sleeveLong;
  const supporterTotal = supporterBaseTotal + supporterLongSleeveTotal;
  const extraShirtCount = extraTeamShirtCount(orderPayload.extraTeamShirts || []);
  const extraShirtTotal = extraShirtCount * categoryPricing.shirtPrice;
  const extraShirtsKey = JSON.stringify(orderPayload.extraTeamShirts || []);
  const grandTotal = kitsTotal + supporterTotal + extraShirtTotal;
  const additionalOrderDesigns = savedOrderDesigns.filter((item) => item.id !== editingOrderDesignId);
  const savedDesignSubtotal = additionalOrderDesigns.reduce((total, item) => total + Math.max(0, Number(item.payload?.grandTotal) || 0), 0);
  const combinedGrandTotal = grandTotal + savedDesignSubtotal;
  const orderDesignCount = additionalOrderDesigns.length + 1;
  const shippingUnitCount = unitCount + extraShirtCount + supporterCount
    + additionalOrderDesigns.reduce((total, item) => total + designOrderUnitCount(item.payload), 0);
  const selectedShippingRate = uniformShippingRate(
    shipping.country,
    shippingUnitCount,
    shipping.fulfillmentMethod,
  );
  const sportLabel = sports.find((sport) => sport.slug === activeSport)?.label || activeSport;
  const [config, setConfig] = useState(null);
  const [quotedOrder, setQuotedOrder] = useState(null);
  const [calculating, setCalculating] = useState(false);
  const [checkoutError, setCheckoutError] = useState(null);
  const [addressValidationAttempted, setAddressValidationAttempted] = useState(false);
  const [useDifferentOrderContact, setUseDifferentOrderContact] = useState(false);
  const [cardCheckout, setCardCheckout] = useState(null);
  const [startingCard, setStartingCard] = useState(false);
  const [placingLocalOrder, setPlacingLocalOrder] = useState(false);
  const [savingDesign, setSavingDesign] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showPrintQuote, setShowPrintQuote] = useState(false);
  const [emailingQuote, setEmailingQuote] = useState(false);
  const [emailQuoteStatus, setEmailQuoteStatus] = useState(null);
  const accountRequiredError = /sign in/i.test(`${error || ""} ${checkoutError || ""}`);
  const shippingContact = {
    name: `${shipping.firstName || ""} ${shipping.lastName || ""}`.trim(),
    email: shipping.email || "",
    phone: shipping.phone || "",
    club: shipping.company || "",
    notes: "",
  };
  const showOrderContact = useDifferentOrderContact;
  const checkoutContact = showOrderContact ? contact : shippingContact;
  const addressVerification = useUsShippingAddress({
    shipping,
    setShipping,
    config: config?.usAddressVerification,
    email: checkoutContact.email,
    storageKey: "studio:" + uniformDraftScope(),
  });
  const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(checkoutContact.email.trim());
  const contactNameValid = checkoutContact.name.trim().length > 1;
  const supportedUsRegions = config?.usAddressVerification?.required ? config.usAddressVerification.regions : undefined;
  const addressValidation = validateUniformShippingAddress(shipping, supportedUsRegions);
  const addressRegions = uniformAddressRegions(shipping.country, supportedUsRegions);
  const shippingComplete = Boolean(selectedShippingRate && addressValidation.valid && addressVerification.canShip
    && (shipping.country !== "US" || config !== null));
  const canCheckout = minimumKitsMet && contactNameValid && emailValid && shippingComplete && (!fanJerseyAdded || supporterCount > 0);
  const automaticQuoteKey = JSON.stringify({
    shipping,
    contact: checkoutContact,
    fanJerseyAdded,
    supporterJerseys: fanJerseyAdded ? supporterJerseys : [],
    grandTotal: combinedGrandTotal,
    shippingUnitCount,
  });
  const totals = canCheckout && quotedOrder?.key === automaticQuoteKey ? quotedOrder.totals : null;
  const canPlaceOrder = Boolean(accountToken && totals && termsAccepted);
  const cardSession = accountToken && cardCheckout?.accountToken === accountToken
    && cardCheckout.key === automaticQuoteKey ? cardCheckout.session : null;
  const quoteReference = `C767-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${String(orderPayload.projectId || "DRAFT").replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase() || "DRAFT"}`;
  const quoteLineItems = [
    { key: "kits", label: `${sportLabel} ${categoryPricing.checkoutLabel}`, quantity: unitCount, unitPrice: categoryPricing.fullPrice, total: baseKitsTotal },
    ...kitAddOns.map((item) => ({ key: item.key, label: item.label, quantity: item.count, unitPrice: item.unitPrice, total: item.total })),
    ...(extraShirtCount > 0 ? [{ key: "extra-shirts", label: "Extra team tops", quantity: extraShirtCount, unitPrice: categoryPricing.shirtPrice, total: extraShirtTotal }] : []),
    ...(supporterCount > 0 ? [{ key: "supporter-shirts", label: "Supporter jerseys", quantity: supporterCount, unitPrice: categoryPricing.shirtPrice, total: supporterBaseTotal }] : []),
    ...(supporterLongSleeveCount > 0 ? [{ key: "supporter-long-sleeve", label: "Supporter long-sleeve upgrades", quantity: supporterLongSleeveCount, unitPrice: ADD_ON_PRICES.sleeveLong, total: supporterLongSleeveTotal }] : []),
    ...additionalOrderDesigns.map((item, index) => ({ key: `saved-design-${item.id}`, label: `Saved design ${index + 1} · ${sports.find((sport) => sport.slug === item.payload?.sport)?.label || "Uniform"}`, quantity: 1, unitPrice: Number(item.payload?.grandTotal) || 0, total: Number(item.payload?.grandTotal) || 0 })),
  ];
  const emailPrintableQuote = async () => {
    if (!accountToken || getStoredToken() !== accountToken || !totals) return;
    setEmailingQuote(true);
    setEmailQuoteStatus(null);
    try {
      const result = await emailUniformQuoteCopy({
        quoteReference,
        contact: checkoutContact,
        shipping,
        details: {
          sourceLabel: "Custom Uniform Studio",
          templateName: template?.name || orderPayload.templateName,
          sportLabel,
          fitType: orderPayload.fitType,
          kitType,
          collar,
          sleeve,
          logoApplication,
          unitCount,
          supporterCount,
          orderDesignCount,
          artworkCount: layers.length,
          rosterLineCount: roster.length,
        },
        lineItems: quoteLineItems,
        totals,
      });
      setEmailQuoteStatus({ type: "success", message: result?.demo ? "Preview successful. The live site will email the official quote PDF to support@connect767.com." : (result?.message || "Official quote emailed to support@connect767.com with the PDF attached.") });
    } catch (err) {
      setEmailQuoteStatus({ type: "error", message: err.message || "The quote could not be emailed. Please try again." });
    } finally {
      setEmailingQuote(false);
    }
  };

  useEffect(() => {
    getCheckoutConfig()
      .then(setConfig)
      .catch(() => setConfig({ stripeEnabled: false, paypalEnabled: false }));
  }, []);

  useEffect(() => {
    setQuotedOrder(null);
    setCardCheckout(null);
  }, [fanJerseyAdded, supporterJerseys, unitCount, unitPrice, sleeveSurcharge, roster, extraShirtsKey, savedDesignSubtotal]);

  useEffect(() => {
    setCardCheckout(null);
    setTermsAccepted(false);
    setShowPrintQuote(false);
  }, [accountToken]);

  const updateShipping = (field) => (event) => {
    const value = event.target.value;
    setShipping((current) => field === "country"
      ? {
          ...current,
          country: value,
          state: "",
          postcode: "",
          fulfillmentMethod: value === "DM" ? current.fulfillmentMethod : "shipping",
        }
      : { ...current, [field]: value });
    setQuotedOrder(null);
    setCardCheckout(null);
  };

  const updateFulfillmentMethod = (fulfillmentMethod) => {
    setShipping((current) => ({ ...current, fulfillmentMethod }));
    setQuotedOrder(null);
    setCardCheckout(null);
  };

  const completeOrderPayload = async () => {
    if (!accountToken) throw new Error("Sign in to place or pay for this custom uniform order.");
    if (!termsAccepted) throw new Error("Agree to the custom-order terms before placing or paying for this order.");
    if (!totals || !canCheckout) throw new Error("Complete the contact and shipping details before placing or paying for this order.");
    const previewImage = await capturePreview();
    if (getStoredToken() !== accountToken) throw new Error("Sign in to place or pay for this custom uniform order.");
    const current = {
      ...orderPayload,
      fanJerseyAdded,
      supporterJerseys: fanJerseyAdded ? supporterJerseys : [],
      contact: checkoutContact,
      grandTotal,
      previewImage,
    };
    return {
      ...current,
      designs: combineOrderDesigns?.(current) || [current],
      grandTotal: combinedGrandTotal,
      customOrderTermsAccepted: true,
      customOrderTermsVersion: UNIFORM_ORDER_TERMS_VERSION,
    };
  };

  useEffect(() => {
    setCalculating(false);
    if (!canCheckout) return undefined;
    let cancelled = false;
    const timeoutId = window.setTimeout(async () => {
      setAddressValidationAttempted(true);
      setCalculating(true);
      setCheckoutError(null);
      try {
        const current = { ...orderPayload, contact: checkoutContact, fanJerseyAdded, supporterJerseys, grandTotal };
        const orderTotals = await quoteUniformCheckout({
          ...current,
          designs: combineOrderDesigns?.(current) || [current],
          grandTotal: combinedGrandTotal,
        }, checkoutContact.email, shipping);
        if (!cancelled) setQuotedOrder({ key: automaticQuoteKey, totals: orderTotals });
      } catch (err) {
        if (!cancelled) setCheckoutError(err.message || "Couldn't calculate tax and shipping.");
      } finally {
        if (!cancelled) setCalculating(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [canCheckout, automaticQuoteKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveDesignToOrder = async (addAnother = false) => {
    setSavingDesign(true);
    setCheckoutError(null);
    try {
      if (addAnother) await onAddAnotherDesign?.();
      else await onSaveOrderDesign?.();
    } catch (saveError) {
      setCheckoutError(saveError?.message || "The design could not be saved to this order.");
    } finally {
      setSavingDesign(false);
    }
  };

  const startCardPayment = async () => {
    if (!canPlaceOrder) return;
    // Fetch the secure card UI while the payment intent is being created so
    // customers do not wait on the Stripe chunk after the network round trip.
    void loadUniformStripePayment();
    setStartingCard(true);
    setCheckoutError(null);
    try {
      const session = await createUniformPaymentIntent(await completeOrderPayload(), checkoutContact.email, shipping);
      setCardCheckout({ key: automaticQuoteKey, accountToken, session });
    } catch (err) {
      setCheckoutError(err.message || "Couldn't start card payment.");
    } finally {
      setStartingCard(false);
    }
  };

  const placeLocalDominicaOrder = async () => {
    if (!canPlaceOrder || shipping.country !== "DM") return;
    setPlacingLocalOrder(true);
    setCheckoutError(null);
    try {
      const result = await createUniformLocalDominicaOrder(
        await completeOrderPayload(),
        checkoutContact.email,
        shipping,
      );
      showCheckoutReceipt(navigate, result, "local-dominica");
    } catch (err) {
      setCheckoutError(err.message || "Couldn't reserve this order for local payment.");
      setPlacingLocalOrder(false);
    }
  };

  return (
    <div>
      <div className="mb-5">
        <p className="font-label text-[10px] font-bold uppercase tracking-[0.18em] text-primary-700">
          Final step
        </p>
        <h2 className="mt-1 font-heading text-2xl font-semibold text-foreground-950">
          Review your team order
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-foreground-500">
          Confirm the design and roster. Tax, shipping and the final total update automatically when the delivery details are complete.
        </p>
        <p role="status" className="mt-2 text-xs font-semibold text-primary-700">
          {sportLabel}: minimum {minimumKits} full kits. {minimumKitsMet ? "Minimum met." : `Add ${minimumKits - unitCount} more to continue.`} Extra shirts do not count.
        </p>
        {onView3d && (
          <button
            type="button"
            onClick={onView3d}
            className="mt-3 inline-flex items-center gap-2 rounded-full border border-primary-300 bg-primary-50 px-3.5 py-2 text-xs font-semibold text-primary-800 transition hover:-translate-y-0.5 hover:border-primary-500 hover:bg-primary-100 cursor-pointer"
          >
            <i className="ri-3d-cube-sphere-line text-sm" />
            View uniform design in 3D
          </button>
        )}
        {collar === "Polo" && (
          <div role="note" className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-950">
            <i className="ri-information-line mt-0.5 text-sm" aria-hidden="true" />
            <span>This design uses a polo-style collar. The ${ADD_ON_PRICES.collarPolo.toFixed(2)} per-kit collar charge is included automatically.</span>
          </div>
        )}
      </div>

      {!accountToken && (
        <div className="mb-4 rounded-xl border border-accent-300 bg-accent-50 p-4 text-sm text-accent-950">
          <p className="font-bold">Account required to place your order</p>
          <p className="mt-1 text-xs leading-relaxed">You can review your design and delivery totals here. Sign in or create an account to complete your custom uniform order.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button to={signInHref} variant="primary" size="sm">Sign In</Button>
            <Button to={authRedirectHref("register", returnPath, { buyer: true })} variant="secondary" size="sm">Create Account</Button>
          </div>
        </div>
      )}

      <div className="space-y-2 mb-4">
        <ReviewRow
          icon="ri-palette-line"
          title="Design"
          value={`${sportLabel} · ${template?.name || "Blank Canvas"}`}
          meta={`${collar} collar · ${sleeve} sleeve · ${layers.length} artwork layer${layers.length === 1 ? "" : "s"}`}
          onEdit={() => onEditStep("design")}
        />
        <ReviewRow
          icon="ri-settings-4-line"
          title="Fit & production"
          value={`${categoryPricing.fullLabel}${extraShirtCount ? ` + ${extraShirtCount} extra top${extraShirtCount === 1 ? "" : "s"}` : ""} · ${logoApplication}`}
          meta={`Base price $${categoryPricing.fullPrice.toFixed(2)}${kitAddOns.length ? " · Add-ons itemized below" : ""}`}
          onEdit={() => onEditStep("design")}
        />
        <ReviewRow
          icon="ri-team-line"
          title="Roster"
          value={`${unitCount} kit${unitCount === 1 ? "" : "s"} · ${roster.length} player row${roster.length === 1 ? "" : "s"}`}
          meta={`${roster.length ? roster.slice(0, 3).map((entry) => entry.name).join(", ") + (roster.length > 3 ? "…" : "") : "No players added"}${sportConfigFor(activeSport).hasSocks ? ` · ${orderPayload.socksQuantity ?? 0} socks` : ""}`}
          onEdit={() => onEditStep("roster")}
        />
      </div>

      <div className="mb-5 rounded-2xl border border-background-200 bg-background-50 p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground-900">Order Designs</h3>
            <p className="mt-0.5 text-[10px] text-foreground-500">Save this design or add another category to the same order.</p>
          </div>
          <span className="rounded-full bg-primary-100 px-2.5 py-1 text-[10px] font-bold text-primary-800">
            {orderDesignCount} item{orderDesignCount === 1 ? "" : "s"}
          </span>
        </div>
        {additionalOrderDesigns.length > 0 && (
          <div className="mt-3 space-y-2">
            {additionalOrderDesigns.map((item, index) => {
              const savedSport = sports.find((sport) => sport.slug === item.payload?.sport)?.label || item.payload?.sport || "Uniform";
              return (
                <div key={item.id} className="flex items-center gap-2 rounded-xl border border-background-200 bg-white p-2.5">
                  {item.payload?.previewImage ? <img src={item.payload.previewImage} alt="" className="h-12 w-12 rounded-lg border border-background-200 object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary-50 text-primary-700"><i className="ri-shirt-line" /></span>}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-bold text-foreground-900">Design {index + 1}: {savedSport}</p>
                    <p className="truncate text-[10px] text-foreground-500">{item.payload?.template || "Custom design"} · {rosterUnitCount(item.payload?.roster || [])} kits · ${(Number(item.payload?.grandTotal) || 0).toFixed(2)}</p>
                  </div>
                  <button type="button" onClick={() => onEditOrderDesign?.(item)} className="rounded-lg px-2 py-1 text-[10px] font-bold text-primary-700 hover:bg-primary-50">Edit</button>
                  <button type="button" onClick={() => onRemoveOrderDesign?.(item.id)} className="flex h-7 w-7 items-center justify-center rounded-lg text-red-600 hover:bg-red-50" aria-label={`Remove ${savedSport} design`}><i className="ri-delete-bin-6-line" /></button>
                </div>
              );
            })}
          </div>
        )}
        <div className="studio-order-design-actions mt-3 grid gap-2">
          <Button type="button" variant="secondary" disabled={savingDesign || !minimumKitsMet} onClick={() => saveDesignToOrder(false)} icon="ri-save-3-line">
            {savingDesign ? "Saving…" : editingOrderDesignId ? "Update Saved Design" : "Save Design"}
          </Button>
          <Button type="button" variant="primary" disabled={savingDesign || !minimumKitsMet || orderDesignCount >= 10} onClick={() => saveDesignToOrder(true)} icon="ri-add-line">
            {orderDesignCount >= 10 ? "10 Design Maximum Reached" : "Save & Add Another Design"}
          </Button>
        </div>
      </div>

      <div className="mb-5 rounded-2xl bg-primary-950 p-4 text-background-50 shadow-[0_14px_30px_rgba(0,48,30,0.2)]">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="font-label text-[10px] font-bold uppercase tracking-[0.16em] text-background-50/55">
              Full order total
            </p>
            <p className="mt-1 font-heading text-3xl font-semibold">
              {totals ? formatUsd(totals.total) : calculating ? "Calculating…" : "Waiting for address"}
            </p>
          </div>
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-background-50/75">
            {totals ? "Ready to pay" : calculating ? "Updating total" : "Automatic calculation"}
          </span>
        </div>
        <div className="mt-3 space-y-1 border-t border-white/15 pt-3 text-xs text-background-50/70">
          <div className="flex justify-between"><span>{unitCount} {categoryPricing.checkoutLabel} × ${categoryPricing.fullPrice.toFixed(2)}</span><span>${baseKitsTotal.toFixed(2)}</span></div>
          {kitAddOns.map((item) => (
            <div key={item.key} className="flex justify-between gap-3">
              <span>{item.label} · {item.count} × ${item.unitPrice.toFixed(2)}</span>
              <span>${item.total.toFixed(2)}</span>
            </div>
          ))}
          {extraShirtCount > 0 && <div className="flex justify-between"><span>{extraShirtCount} extra top{extraShirtCount === 1 ? "" : "s"} × ${categoryPricing.shirtPrice.toFixed(2)}</span><span>${extraShirtTotal.toFixed(2)}</span></div>}
          {fanJerseyAdded && <div className="flex justify-between"><span>{supporterCount} supporter jersey{supporterCount === 1 ? "" : "s"} × ${categoryPricing.shirtPrice.toFixed(2)}</span><span>${supporterBaseTotal.toFixed(2)}</span></div>}
          {supporterLongSleeveCount > 0 && <div className="flex justify-between"><span>{supporterLongSleeveCount} supporter long-sleeve upgrade{supporterLongSleeveCount === 1 ? "" : "s"} × ${ADD_ON_PRICES.sleeveLong.toFixed(2)}</span><span>${supporterLongSleeveTotal.toFixed(2)}</span></div>}
          {additionalOrderDesigns.map((item, index) => (
            <div key={item.id} className="flex justify-between gap-3"><span>Saved design {index + 1} · {sports.find((sport) => sport.slug === item.payload?.sport)?.label || "Uniform"}</span><span>${(Number(item.payload?.grandTotal) || 0).toFixed(2)}</span></div>
          ))}
          <div className="flex justify-between"><span>Subtotal</span><span>${(totals?.subtotal ?? combinedGrandTotal).toFixed(2)}</span></div>
          <div className="flex justify-between"><span>Tax</span><span>{totals ? `$${totals.tax.toFixed(2)}` : "—"}</span></div>
          <div className="flex justify-between"><span>{totals?.shippingLabel || "Shipping"}</span><span>{totals ? shippingPriceFormat.format(totals.shipping) : "—"}</span></div>
          {totals && <div className="mt-2 flex justify-between border-t border-white/15 pt-2 text-sm font-bold"><span>Total</span><span>${totals.total.toFixed(2)}</span></div>}
        </div>
        <p className="mt-3 flex items-center gap-2 border-t border-white/15 pt-3 text-[11px] font-semibold text-background-50/80">
          <i className="ri-information-line text-sm" aria-hidden="true" />
          <span><span className="block">{getCurrencyDisclosure()}</span><span className="block">Custom design uniforms are non-refundable.</span></span>
        </p>
      </div>

      <div className="border-t border-background-200 pt-5">
        <fieldset className="mb-4">
          <legend className="text-sm font-semibold text-foreground-900">Delivery Method</legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={shipping.fulfillmentMethod !== "local-pickup"}
              onClick={() => updateFulfillmentMethod("shipping")}
              className={`rounded-xl border px-3 py-3 text-left text-xs font-semibold transition ${shipping.fulfillmentMethod !== "local-pickup" ? "border-primary-500 bg-primary-50 text-primary-900" : "border-background-200 bg-white text-foreground-700"}`}
            >
              <i className="ri-truck-line mr-2" aria-hidden="true" />Ship Order
            </button>
            {shipping.country === "DM" && (
              <button
                type="button"
                aria-pressed={shipping.fulfillmentMethod === "local-pickup"}
                onClick={() => updateFulfillmentMethod("local-pickup")}
                className={`rounded-xl border px-3 py-3 text-left text-xs font-semibold transition ${shipping.fulfillmentMethod === "local-pickup" ? "border-primary-500 bg-primary-50 text-primary-900" : "border-background-200 bg-white text-foreground-700"}`}
              >
                <i className="ri-store-2-line mr-2" aria-hidden="true" />Local Pickup in Dominica
              </button>
            )}
          </div>
        </fieldset>
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground-900">{shipping.fulfillmentMethod === "local-pickup" ? "Pickup Contact & Address" : "Shipping Address"} <RequiredIndicator /></h3>
        <p className="mb-3 mt-1 text-[11px] font-label text-foreground-500">
          {shipping.fulfillmentMethod === "local-pickup"
            ? "Local pickup includes a US$60.00 service charge for customs-clearance processing, brokerage services and scheduling the pickup location. Any government customs duties, taxes or assessments required to release the items are charged separately to the customer."
            : `Custom-uniform shipping is calculated from this address and ${shippingUnitCount} total order unit${shippingUnitCount === 1 ? "" : "s"}.`}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Input error={addressValidationAttempted && addressValidation.errors.firstName} aria-invalid={addressValidationAttempted && Boolean(addressValidation.errors.firstName)} placeholder="First name *" aria-label="Shipping first name" autoComplete="given-name" value={shipping.firstName} onChange={updateShipping("firstName")} />
          <Input error={addressValidationAttempted && addressValidation.errors.lastName} aria-invalid={addressValidationAttempted && Boolean(addressValidation.errors.lastName)} placeholder="Last name *" aria-label="Shipping last name" autoComplete="family-name" value={shipping.lastName} onChange={updateShipping("lastName")} />
          <Input className="col-span-2" type="email" error={addressValidationAttempted && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(shipping.email || "").trim())} aria-invalid={addressValidationAttempted && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(shipping.email || "").trim())} placeholder="Email address *" aria-label="Shipping email address" autoComplete="email" value={shipping.email || ""} onChange={updateShipping("email")} />
          <Input className="col-span-2" type="tel" placeholder="Phone number" aria-label="Shipping phone number" autoComplete="tel" value={shipping.phone || ""} onChange={updateShipping("phone")} />
          <Input className="col-span-2" placeholder="Company (optional)" aria-label="Shipping company" autoComplete="organization" value={shipping.company} onChange={updateShipping("company")} />
          <UsShippingStreet verification={addressVerification} error={addressValidationAttempted && addressValidation.errors.address1} aria-invalid={addressValidationAttempted && Boolean(addressValidation.errors.address1)} className="col-span-2" placeholder="Street address *" aria-label="Shipping street address" autoComplete="address-line1" value={shipping.address1} onChange={updateShipping("address1")} />
          <Input className="col-span-2" placeholder="Apartment, suite or unit" aria-label="Shipping address line two" autoComplete="address-line2" value={shipping.address2} onChange={updateShipping("address2")} />
          <Input error={addressValidationAttempted && addressValidation.errors.city} aria-invalid={addressValidationAttempted && Boolean(addressValidation.errors.city)} placeholder="City *" aria-label="Shipping city" autoComplete="address-level2" value={shipping.city} onChange={updateShipping("city")} />
          {addressRegions.length ? (
            <Select error={addressValidationAttempted && addressValidation.errors.state} aria-invalid={addressValidationAttempted && Boolean(addressValidation.errors.state)} aria-label="Shipping region" autoComplete="address-level1" value={shipping.state} onChange={updateShipping("state")}>
              <option value="">{shipping.country === "CA" ? "Province / territory *" : "State *"}</option>
              {addressRegions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </Select>
          ) : (
            <Input placeholder="Region / parish" aria-label="Shipping region" autoComplete="address-level1" value={shipping.state} onChange={updateShipping("state")} />
          )}
          <Input error={addressValidationAttempted && addressValidation.errors.postcode} aria-invalid={addressValidationAttempted && Boolean(addressValidation.errors.postcode)} placeholder={shipping.country === "US" ? "ZIP code *" : shipping.country === "CA" ? "Postal code *" : shipping.country === "MX" ? "Postal code *" : "Postal code (optional)"} aria-label="Shipping postal code" autoComplete="postal-code" value={shipping.postcode} onChange={updateShipping("postcode")} />
          <Select aria-label="Shipping country" value={shipping.country} onChange={updateShipping("country")}>
            {UNIFORM_SHIPPING_COUNTRIES.map((zone) => (
              <optgroup key={zone.label} label={zone.label}>
                {zone.countries.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </optgroup>
            ))}
          </Select>
        </div>
        <UsShippingStatus verification={addressVerification} />
        {addressValidationAttempted && !addressValidation.valid && (
          <p role="alert" className="mt-2 rounded-lg border border-accent-300 bg-accent-50 px-3 py-2 text-[11px] font-semibold text-accent-900">
            {addressValidation.message}
          </p>
        )}
        <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-xl border border-background-200 bg-background-50 px-3 py-2.5 text-xs font-semibold text-foreground-800">
          <input
            type="checkbox"
            checked={useDifferentOrderContact}
            onChange={(event) => setUseDifferentOrderContact(event.target.checked)}
            className="h-4 w-4 rounded border-background-300 text-primary-600 focus:ring-primary-500"
          />
          Order Contact if different from above
        </label>
        {showOrderContact && (
          <div className="mt-3 rounded-2xl border border-background-200 bg-background-50 p-3.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground-900">Order contact <RequiredIndicator /></h3>
            <p className="mb-3 mt-1 text-[11px] font-label text-foreground-500">
              We send the receipt, production proof and order updates here.
            </p>
            <div className="space-y-2">
              <Input
                error={addressValidationAttempted && !contactNameValid}
                aria-invalid={addressValidationAttempted && !contactNameValid}
                placeholder="Contact name *"
                aria-label="Order contact name"
                value={contact.name}
                onChange={(event) => setContact((current) => ({ ...current, name: event.target.value }))}
              />
              <Input
                type="email"
                error={addressValidationAttempted && !emailValid}
                aria-invalid={addressValidationAttempted && !emailValid}
                placeholder="Email address *"
                aria-label="Order contact email address"
                value={contact.email}
                onChange={(event) => setContact((current) => ({ ...current, email: event.target.value }))}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  placeholder="Phone"
                  aria-label="Order contact phone number"
                  value={contact.phone}
                  onChange={(event) => setContact((current) => ({ ...current, phone: event.target.value }))}
                />
                <Input
                  placeholder="Club / team"
                  aria-label="Club or team name"
                  value={contact.club}
                  onChange={(event) => setContact((current) => ({ ...current, club: event.target.value }))}
                />
              </div>
              <Textarea
                rows={2}
                placeholder="Deadline, delivery destination or production notes…"
                aria-label="Additional order notes"
                value={contact.notes}
                onChange={(event) => setContact((current) => ({ ...current, notes: event.target.value }))}
              />
            </div>
          </div>
        )}
        {selectedShippingRate && (
          <div role="note" className="mt-3 rounded-xl border border-primary-200 bg-primary-50 px-3 py-2.5 text-[11px] leading-relaxed text-primary-900">
            {selectedShippingRate.zone === "local-pickup" ? (
              <><span className="font-semibold">Local pickup in Dominica:</span> US${selectedShippingRate.amount.toFixed(2)} service charge. Includes customs-clearance processing, brokerage services and scheduling the pickup location. Any government customs duties, taxes or assessments required to release the items are charged separately to the customer.</>
            ) : (
              <><span className="font-semibold">{selectedShippingRate.zoneLabel} zone:</span>{" "}{shippingPriceFormat.format(selectedShippingRate.amount)} shipping for {selectedShippingRate.rangeLabel || (shippingUnitCount < 50 ? "orders under 50 units" : "orders of 50 units or more")}.</>
            )}
          </div>
        )}
        <div role="status" className="mt-3 flex items-start gap-2 rounded-xl border border-background-200 bg-background-50 px-3 py-2.5 text-[11px] leading-relaxed text-foreground-600">
          <i className={`${calculating ? "ri-loader-4-line animate-spin" : totals ? "ri-checkbox-circle-line text-primary-700" : "ri-calculator-line"} mt-0.5 text-sm`} aria-hidden="true" />
          <span>{calculating ? "Calculating tax, shipping and the final total…" : totals ? "Tax, shipping and the final total are up to date." : "Tax, shipping and the final total will calculate automatically when the required address fields are complete."}</span>
        </div>
      </div>

      <div className="pt-4">
        {!isLiveApi && <DemoModeNotice className="mb-3" />}
        {error && (
          <p className="mb-3 flex items-start gap-1.5 text-xs font-label text-accent-600">
            <i className="ri-error-warning-line mt-0.5 flex-shrink-0" />
            {error}
          </p>
        )}
        {checkoutError && <p className="mb-3 text-xs font-label text-accent-600">{checkoutError}</p>}
        {accountToken && accountRequiredError && (
          <Button to={signInHref} variant="primary" className="mb-3 w-full" icon="ri-login-box-line">
            Sign In &amp; Return to This Order
          </Button>
        )}

        {accountToken && !totals && (
          <div className="mb-4 rounded-2xl border border-background-200 bg-background-50 p-3.5">
            <h3 className="text-sm font-semibold text-foreground-900">Payment Options</h3>
            <p className="mb-3 mt-1 text-[10px] leading-relaxed text-foreground-500">
              Complete the required contact and delivery fields. Tax, shipping and the final total calculate automatically.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-primary-200 bg-primary-50 p-3 text-center">
                <i className="ri-bank-card-line text-xl text-primary-700" />
                <p className="mt-1 text-xs font-semibold text-foreground-900">Credit or debit card</p>
                <p className="text-[10px] text-foreground-500">Secure Stripe checkout</p>
              </div>
              <div className="rounded-xl border border-background-200 bg-background-100/60 p-3 text-center">
                <i className="ri-paypal-line text-xl text-[#0070ba]" />
                <p className="mt-1 text-xs font-semibold text-foreground-900">PayPal</p>
                <p className="text-[10px] text-foreground-500">Pay with your PayPal account</p>
              </div>
              {shipping.country === "DM" && (
                <div className="col-span-2 rounded-xl border border-[#159447] bg-[#effcf4] p-3 text-left">
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#08743f] text-lg text-white">
                      <i className="ri-shake-hands-line" />
                    </span>
                    <span>
                      <span className="block text-xs font-bold text-[#064b2b]">Pay Locally in Dominica</span>
                      <span className="mt-0.5 block text-[10px] leading-relaxed text-foreground-600">Arrange payment in person after checkout.</span>
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {accountToken && totals && (
          <div className="mb-4 rounded-2xl border border-background-200 bg-background-50 p-3.5">
            <button
              type="button"
              onClick={() => setShowPrintQuote(true)}
              className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl border border-primary-300 bg-white px-4 py-3 text-sm font-bold text-primary-800 transition hover:border-primary-500 hover:bg-primary-50"
            >
              <i className="ri-printer-line" aria-hidden="true" />
              Generate Official Quote
            </button>
            <h3 className="mb-3 text-sm font-semibold text-foreground-900">Choose Payment Method</h3>
            <div className="mb-3 grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-primary-200 bg-primary-50 p-3 text-center">
                <i className="ri-bank-card-line text-xl text-primary-700" />
                <p className="mt-1 text-xs font-semibold text-foreground-900">Credit or debit card</p>
                <p className="text-[10px] text-foreground-500">Secure Stripe checkout</p>
              </div>
              <div className="rounded-xl border border-background-200 bg-background-100/60 p-3 text-center">
                <i className="ri-paypal-line text-xl text-[#0070ba]" />
                <p className="mt-1 text-xs font-semibold text-foreground-900">PayPal</p>
                <p className="text-[10px] text-foreground-500">Pay with your PayPal account</p>
              </div>
              {shipping.country === "DM" && (
                <div className="relative col-span-2 overflow-hidden rounded-xl border border-[#159447] bg-gradient-to-r from-[#effcf4] via-white to-[#f4fff7] p-3.5 text-left shadow-[0_8px_22px_rgba(0,92,48,0.08)]">
                  <span className="absolute inset-y-0 right-0 w-20 bg-[linear-gradient(135deg,transparent_18%,#0a6136_18%,#0a6136_40%,#f4cf18_40%,#f4cf18_50%,#111_50%,#111_60%,#fff_60%,#fff_70%,#0a6136_70%)] opacity-90" />
                  <div className="relative flex items-center gap-3 pr-16">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#08743f] text-xl text-white shadow-sm">
                      <i className="ri-shake-hands-line" />
                    </span>
                    <span>
                      <span className="block text-sm font-bold text-[#064b2b]">Pay Locally in Dominica</span>
                      <span className="mt-0.5 block text-[10px] leading-relaxed text-foreground-600">Complete your order now and arrange payment in person on the island.</span>
                    </span>
                  </div>
                </div>
              )}
            </div>
            <UniformOrderAgreement accepted={termsAccepted} onChange={setTermsAccepted} />
            {config?.stripeEnabled && !cardSession && (
              <Button type="button" variant="primary" className="w-full" disabled={!isLiveApi || startingCard || !canPlaceOrder} onClick={startCardPayment} icon="ri-bank-card-line">
                {startingCard ? "Opening secure payment…" : `Pay $${totals.total.toFixed(2)} by card`}
              </Button>
            )}
            {cardSession && config?.stripePublishableKey && (
              <Suspense fallback={<p className="text-xs text-foreground-500">Loading secure card form…</p>}>
                <UniformStripePayment
                  publishableKey={config.stripePublishableKey}
                  session={cardSession}
                  onError={setCheckoutError}
                  termsAccepted={termsAccepted}
                />
              </Suspense>
            )}
            {config?.stripeEnabled && config?.paypalEnabled && <div className="my-3 flex items-center gap-2 text-[10px] text-foreground-400"><span className="h-px flex-1 bg-background-200" />or<span className="h-px flex-1 bg-background-200" /></div>}
            {config?.paypalEnabled && (
              <PaypalButton
                clientId={config.paypalClientId}
                disabled={!isLiveApi || !canPlaceOrder}
                createOrder={async () => {
                  const result = await createUniformPaypalOrder(await completeOrderPayload(), checkoutContact.email, shipping);
                  return { orderId: result.orderId, paypalOrderId: result.paypalOrderId, accessToken: result.accessToken };
                }}
                captureOrder={(...args) => {
                  if (getStoredToken() !== accountToken) throw new Error("Sign in to pay for this custom uniform order.");
                  if (!termsAccepted) throw new Error("Agree to the custom-order terms before paying.");
                  return captureUniformPaypalOrder(...args);
                }}
                onSuccess={(id, result) => showCheckoutReceipt(navigate, result, "paid", id)}
                onError={setCheckoutError}
              />
            )}
            {!config?.stripeEnabled && !config?.paypalEnabled && <p className="text-xs font-label text-foreground-500">Online payment is not configured yet.</p>}
            {shipping.country === "DM" && (
              <>
                <div className="my-3 flex items-center gap-2 text-[10px] text-foreground-400"><span className="h-px flex-1 bg-background-200" />or pay on island<span className="h-px flex-1 bg-background-200" /></div>
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full border-primary-500 bg-primary-50 text-primary-800 hover:bg-primary-100"
                  disabled={placingLocalOrder || !canPlaceOrder}
                  onClick={placeLocalDominicaOrder}
                  icon="ri-map-pin-2-line"
                >
                  {placingLocalOrder ? "Reserving order…" : "Place order — pay locally in Dominica"}
                </Button>
                <p className="mt-2 text-center text-[10px] leading-relaxed text-foreground-500">Payment instructions will be emailed after checkout. Production begins after local payment is confirmed.</p>
              </>
            )}
          </div>
        )}

        <PrintableUniformQuote
          open={Boolean(accountToken && showPrintQuote && totals)}
          onClose={() => setShowPrintQuote(false)}
          onEmail={emailPrintableQuote}
          emailing={emailingQuote}
          emailStatus={emailQuoteStatus}
          quoteReference={quoteReference}
          templateName={template?.name || orderPayload.templateName}
          sportLabel={sportLabel}
          fitType={orderPayload.fitType}
          kitType={kitType}
          collar={collar}
          sleeve={sleeve}
          logoApplication={logoApplication}
          unitCount={unitCount}
          roster={roster}
          supporterCount={supporterCount}
          orderDesignCount={orderDesignCount}
          artworkCount={layers.length}
          contact={checkoutContact}
          shipping={shipping}
          lineItems={quoteLineItems}
          totals={totals}
        />

        <p className="mt-2 text-center text-[10px] font-label leading-relaxed text-foreground-400">Payments are processed securely by Stripe or PayPal. The production team confirms artwork before manufacturing.</p>
      </div>
    </div>
  );
}

function ReviewRow({ icon, title, value, meta, onEdit }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-background-200 bg-background-50 p-3.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-100 text-primary-800">
        <i className={icon} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-foreground-400">{title}</p>
        <p className="mt-0.5 truncate text-sm font-semibold text-foreground-900">{value}</p>
        <p className="mt-0.5 text-[11px] font-label text-foreground-500">{meta}</p>
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="rounded-lg px-2 py-1 text-[11px] font-semibold text-primary-700 hover:bg-primary-50 cursor-pointer"
      >
        Edit
      </button>
    </div>
  );
}

