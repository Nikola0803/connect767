import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../hooks/useAuth";
import { basketballKitRule, basketballSocksRequested } from "../../../shared/uniformPromptRules.js";
import { skinLibrary, skinGroups, skinDataUri, findSkin } from "../../data/skins";
import {
  zoneColorPalette,
  fitTypeOptions,
  kitTypeOptions,
  ADD_ON_PRICES,
  minimumFullKitsFor,
  uniformPricingFor,
  shirtSizeOptions,
  sportConfigFor,
} from "../../data/uniforms";
import { NO_DETECTED_SOURCE_ELEMENTS, zoneOverlapWarnings, zoneValidation } from "./uniformZoneModel";
import {
  DEFAULT_STUDIO_BACKGROUND,
  STUDIO_BACKGROUND_PRESETS,
  isStudioHex,
} from "./studioBackgrounds";
import AIUniformComposer from "./AIUniformComposer";
import CollarAttachment from "./CollarAttachment";
import { RequiredIndicator } from "../ui/FormField";
import {
  aiSecurityHeaders,
  clearDesignHistory,
  importDesignHistory,
  initializeDesignSecurity,
  loadDesignHistory,
  newAIRequestId,
  refreshDesignSecurity,
  downloadProductionPackage,
  saveDesignHistoryEntry,
  startDesignConversation,
} from "../../lib/designSecurity";

/** #rrggbb → {r,g,b}, tolerating a missing leading hash. */
function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/**
 * Shifts a color toward black (amount < 0) or white (amount > 0) on a
 * -100…100 scale — the "navy → royal blue" style ramp, done by mixing
 * rather than naive channel addition so a saturated color stays on its own
 * hue instead of washing out to grey at the extremes.
 */
function shadeColor(hex, amount) {
  if (!amount) return hex;
  const { r, g, b } = hexToRgb(hex);
  const t = Math.abs(amount) / 100;
  const target = amount > 0 ? 255 : 0;
  return `#${toHex(r + (target - r) * t)}${toHex(g + (target - g) * t)}${toHex(b + (target - b) * t)}`;
}

const isHex = (v) => /^#[0-9a-fA-F]{6}$/.test(v);

/**
 * One recolorable zone. Presets stay the fast path (most teams pick a club
 * color and move on), with a full-gamut picker behind a toggle for the
 * clubs whose color is a specific hex, plus a shade slider so a chosen
 * color can be pushed lighter/darker without hunting for a second swatch.
 */
function ColorRow({ label, value, onChange, zone, onHoverZone }) {
  const hoverable = Boolean(zone && onHoverZone);
  const [custom, setCustom] = useState(false);
  const [base, setBase] = useState(value);
  const [shade, setShade] = useState(0);

  useEffect(() => {
    if (!isHex(value)) return;
    setBase(value);
    setShade(0);
  }, [value]);

  const applyBase = (hex) => {
    setBase(hex);
    onChange(shadeColor(hex, shade));
  };

  const applyShade = (next) => {
    setShade(next);
    onChange(shadeColor(base, next));
  };

  return (
    <div
      className={`mb-5 -mx-2 px-2 py-1.5 rounded-lg transition-colors ${hoverable ? "hover:bg-primary-50/60" : ""}`}
      onMouseEnter={() => hoverable && onHoverZone(zone)}
      onMouseLeave={() => hoverable && onHoverZone(null)}
    >
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-xs font-semibold text-foreground-800 flex items-center gap-1.5">
          {label}
          {hoverable && (
            <i className="ri-eye-line text-foreground-300 text-xs" title="Hover to see this zone on the model" />
          )}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCustom((c) => !c)}
            title={custom ? "Use preset colors" : "Pick any color"}
            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
              custom
                ? "bg-primary-500 text-background-50"
                : "bg-background-100 text-foreground-600 hover:bg-background-200"
            }`}
          >
            {custom ? "Preset" : "Custom"}
          </button>
          <span
            className="w-6 h-6 rounded-full ring-1 ring-background-300 shadow-sm"
            style={{ backgroundColor: value }}
          />
        </div>
      </div>

      {!custom ? (
        <div className="flex flex-wrap gap-2">
          {zoneColorPalette.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Set ${label} to ${c}`}
              aria-pressed={value.toLowerCase() === c.toLowerCase()}
              onClick={() => {
                setBase(c);
                setShade(0);
                onChange(c);
              }}
              className="relative h-8 w-8 rounded-lg cursor-pointer ring-1 ring-black/10 transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary-500"
              style={{ backgroundColor: c }}
            >
              {value.toLowerCase() === c.toLowerCase() && (
                <span className="absolute inset-0 rounded-lg ring-2 ring-offset-2 ring-primary-500" />
              )}
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex gap-2">
            <input
              type="color"
              aria-label={`${label} color`}
              value={isHex(base) ? base : "#000000"}
              onChange={(e) => applyBase(e.target.value)}
              className="h-9 w-12 rounded-lg border border-background-300 bg-background-50 cursor-pointer p-0.5"
            />
            <input
              type="text"
              aria-label={`${label} hex value`}
              value={base}
              maxLength={7}
              onChange={(e) => {
                const v = e.target.value;
                setBase(v);
                if (isHex(v)) onChange(shadeColor(v, shade));
              }}
              placeholder="#0c8a57"
              className="flex-1 min-w-0 px-2.5 py-2 text-xs font-mono rounded-lg border border-background-300 bg-background-50 text-foreground-950 placeholder-foreground-400 focus:outline-none focus:border-primary-400"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-semibold text-foreground-600">Shade</span>
              <span className="text-[10px] font-label text-foreground-400">
                {shade === 0 ? "As picked" : shade > 0 ? `+${shade} lighter` : `${-shade} darker`}
              </span>
            </div>
            <input
              type="range"
              aria-label={`${label} shade`}
              min="-80"
              max="80"
              step="5"
              value={shade}
              onChange={(e) => applyShade(Number(e.target.value))}
              className="w-full h-1.5 rounded-lg appearance-none cursor-pointer accent-primary-500"
              style={{
                background: `linear-gradient(to right, ${shadeColor(
                  isHex(base) ? base : "#000000",
                  -80
                )}, ${isHex(base) ? base : "#000000"}, ${shadeColor(
                  isHex(base) ? base : "#000000",
                  80
                )})`,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function DesignPanel({ sport, collar, setCollar, sleeve, setSleeve, colors, setColors, onHoverZone, twoTone, setTwoTone, hideGarmentColors = false }) {
  useEffect(() => () => onHoverZone?.(null), [onHoverZone]);
  const setZone = (zone) => (color) => {
    setColors((current) => ({
      ...current,
      [zone]: color,
      ...(zone === "body" && twoTone && !twoTone.enabled ? { shorts: color } : {}),
    }));
    if (zone === "shorts" && twoTone) {
      setTwoTone((current) => ({
        ...current,
        enabled: color.toLowerCase() !== colors.body.toLowerCase(),
        colorB: color,
        splitAt: 0.5,
        softness: 0.005,
      }));
    }
  };
  const config = sportConfigFor(sport);
  const colorZones = [
    { key: "body", label: "Shirt body" },
    { key: "collar", label: "Collar" },
    ...(config.sleeveOptions ? [{ key: "sleeve", label: "Sleeve" }] : []),
    { key: "shorts", label: config.bottomLabel },
    ...(config.hasSocks ? [{ key: "socks", label: "Socks" }] : []),
    { key: "shirtStrip", label: "Shirt ends" },
    ...(config.sleeveOptions ? [{ key: "sleeveStrip", label: "Sleeve ends" }] : []),
    { key: "shortsStrip", label: `${config.bottomLabel} ends` },
  ];

  return (
    <div>
      {sport !== "basketball" && <><h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.13em] text-foreground-400">
        Collar &amp; Sleeves
      </h3>
      <div className="mb-1.5">
        <div role="group" aria-label="Collar options">
          <button
            type="button"
            aria-pressed={collar === "Polo"}
            onClick={() => setCollar(collar === "Polo" ? "Crew" : "Polo")}
            className={`min-h-9 w-full rounded-lg border px-3 py-1.5 text-[11px] font-semibold leading-tight transition ${collar === "Polo" ? "border-primary-600 bg-primary-600 text-white" : "border-background-300 bg-background-50 text-foreground-800 hover:border-primary-300"}`}
          >
            Polo Style Collar <span className="ml-1 font-normal">(+${ADD_ON_PRICES.collarPolo.toFixed(2)}/kit)</span>
          </button>
        </div>
      </div>
      {config.sleeveOptions && (
        <div className="mb-1.5">
          <p className="mb-1 text-[11px] leading-snug text-foreground-500">Crew, V-Neck and short sleeves included in base price.</p>
          <div role="group" aria-label="Sleeve options">
            <label className="flex min-h-7 cursor-pointer items-center gap-1.5 text-xs font-semibold leading-snug text-foreground-800">
              <input type="checkbox" checked={sleeve === "Mixed"} onChange={(event) => setSleeve(event.target.checked ? "Mixed" : "Short")} className="accent-primary-600" />
              Mixed Sleeve Team Order
            </label>
          </div>
          {sleeve === "Mixed" && <p className="mt-1 text-[11px] leading-snug text-foreground-500">Choose sleeve length per player in Team Roster. Long sleeves add $2.00 each.</p>}
        </div>
      )}

      </>}
      {!hideGarmentColors && <><h3 className="mb-1.5 border-t border-background-200/70 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400">
        Garment Colors
      </h3>
      <div className="grid grid-cols-4 gap-1" role="group" aria-label="Garment part colors" onMouseLeave={() => onHoverZone?.(null)}>
        {colorZones.map((zone) => <label key={zone.key}
          onMouseEnter={() => onHoverZone?.(zone.key)} onMouseLeave={() => onHoverZone?.(null)}
          onFocus={() => onHoverZone?.(null)} onBlur={() => onHoverZone?.(null)}
          onPointerCancel={() => onHoverZone?.(null)}
          className="relative flex min-h-9 min-w-0 cursor-pointer items-center gap-1 rounded-lg border border-background-200 bg-background-50 px-1.5 py-1 text-left transition hover:border-primary-300 focus-within:border-primary-500 focus-within:ring-2 focus-within:ring-primary-500/20">
          <span className="h-4 w-4 shrink-0 rounded border border-black/10" style={{ backgroundColor: colors[zone.key] }} aria-hidden="true" />
          <span className="min-w-0 text-[10px] font-semibold leading-tight text-foreground-800">{zone.label}</span>
          <input type="color" aria-label={`${zone.label} color`} value={colors[zone.key]} onClick={() => onHoverZone?.(null)} onChange={(event) => { setZone(zone.key)(event.target.value); onHoverZone?.(null); }} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
        </label>)}
      </div></>}
    </div>
  );
}

export function ZoneEditorPanel({
  view,
  onViewChange,
  zoneModel,
  selectedZoneId,
  onSelectZone,
  zoneStyles,
  onUpdateZoneStyle,
  showOutlines,
  onToggleOutlines,
  correctionMode,
  onToggleCorrection,
  onUndo,
  canUndo,
  onResetZone,
  onResetAll,
  sockColor = "#f6f1e7",
  onSockColorChange,
}) {
  const [selectedParent, setSelectedParent] = useState(null);
  useEffect(() => {
    if (selectedZoneId) setSelectedParent(null);
  }, [selectedZoneId]);
  const zones = zoneModel?.[view] || [];
  const garmentFor = (item) => item.id.includes("sock")
    ? "socks"
    : item.id.includes("shorts") || item.id.includes("waistband")
      ? "shorts"
      : "jersey";
  const parentZones = selectedParent ? zones.filter((item) => garmentFor(item) === selectedParent) : [];
  const selected = selectedParent
    ? { id: `parent-${selectedParent}`, name: `Full ${selectedParent} mask` }
    : zones.find((item) => item.id === selectedZoneId) || zones[0];
  const solidSocks = selectedParent === "socks" || selected?.id?.includes("sock");
  const styleSource = selectedParent ? parentZones[0] : selected;
  const style = styleSource ? (zoneStyles?.[view]?.[styleSource.id] || {}) : {};
  const validation = zoneValidation(zones);
  const overlaps = zoneOverlapWarnings(zones);
  const groups = [...new Set(zones.map((item) => item.group))];
  const update = (patch) => {
    if (solidSocks) {
      if (patch.color) onSockColorChange?.(patch.color);
      const solidPatch = {
        color: patch.color || sockColor,
        opacity: 1,
        gradientEnabled: false,
        pattern: "none",
        borderColor: null,
        texture: "fabric",
        ...patch,
      };
      zones.filter((item) => garmentFor(item) === "socks").forEach((item) => onUpdateZoneStyle?.(view, item.id, solidPatch));
    } else if (selectedParent) parentZones.forEach((item) => onUpdateZoneStyle?.(view, item.id, patch));
    else if (selected) onUpdateZoneStyle?.(view, selected.id, patch);
  };

  return (
    <div>
      <div className="rounded-2xl border border-primary-200 bg-primary-50/50 p-3.5 mb-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary-700">Zone verification</p>
            <p className="mt-1 text-xs text-foreground-700 font-label">Inspect outlines first, then drag the orange anchors and blue Bézier handles to correct the selected boundary.</p>
          </div>
          <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${validation.length ? "bg-amber-100 text-amber-800" : "bg-primary-100 text-primary-800"}`}>
            {validation.length || overlaps.length ? `${validation.length + overlaps.length} issue${validation.length + overlaps.length === 1 ? "" : "s"}` : "Paths valid · no overlaps"}
          </span>
        </div>
      </div>
      {overlaps.length > 0 && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
          <strong>Review overlap:</strong> {overlaps.map((item) => item.ids.join(" / ")).join(", ")}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 mb-4">
        {["front", "back"].map((side) => (
          <button key={side} type="button" onClick={() => onViewChange?.(side)} className={`rounded-lg border px-3 py-2 text-xs font-bold capitalize cursor-pointer ${view === side ? "border-primary-600 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-700"}`}>
            {side} zones
          </button>
        ))}
      </div>

      <p className="mb-2 text-[9px] font-bold uppercase tracking-[0.16em] text-foreground-400">Level 1 · Full garment masks</p>
      <div className="grid grid-cols-3 gap-2 mb-4">
        {["jersey", "shorts", "socks"].map((parent) => (
          <button
            key={parent}
            type="button"
            onClick={() => { setSelectedParent(parent); onSelectZone?.(null, view); }}
            className={`rounded-lg border px-2 py-2 text-[10px] font-bold capitalize cursor-pointer ${selectedParent === parent ? "border-primary-600 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-700"}`}
          >
            Full {parent}
          </button>
        ))}
      </div>

      <div className="flex gap-2 mb-4">
        <button type="button" onClick={onToggleOutlines} className={`flex-1 rounded-lg border px-2.5 py-2 text-[11px] font-bold cursor-pointer ${showOutlines ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 bg-white text-foreground-700"}`}>
          <i className="ri-focus-3-line mr-1" /> {showOutlines ? "Hide outlines" : "Show all outlines"}
        </button>
        <button type="button" onClick={onToggleCorrection} className={`flex-1 rounded-lg border px-2.5 py-2 text-[11px] font-bold cursor-pointer ${correctionMode ? "border-accent-500 bg-accent-50 text-accent-800" : "border-background-300 bg-white text-foreground-700"}`}>
          <i className="ri-node-tree mr-1" /> {correctionMode ? "Finish correction" : "Correct boundary"}
        </button>
      </div>

      <p className="mb-2 text-[9px] font-bold uppercase tracking-[0.16em] text-foreground-400">Level 2 · Individual zone masks</p>
      <div className="max-h-60 overflow-y-auto rounded-xl border border-background-200 bg-white p-2 mb-5">
        {groups.map((group) => (
          <div key={group} className="mb-2 last:mb-0">
            <p className="px-2 py-1 text-[9px] font-bold uppercase tracking-[0.15em] text-foreground-400">{group}</p>
            {zones.filter((item) => item.group === group).map((item) => (
              <button key={item.id} type="button" onClick={() => { setSelectedParent(null); onSelectZone?.(item.id, view); }} className={`w-full rounded-lg px-2 py-2 text-left transition cursor-pointer ${selected?.id === item.id ? "bg-primary-600 text-white" : "hover:bg-background-100 text-foreground-700"}`}>
                <span className="block text-[11px] font-bold">{item.name}</span>
                <span className={`block font-mono text-[9px] ${selected?.id === item.id ? "text-white/70" : "text-foreground-400"}`}>{item.id}</span>
              </button>
            ))}
          </div>
        ))}
      </div>

      {selected && (
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-foreground-800">Solid color</label>
            <div className="flex gap-2">
              <input type="color" value={solidSocks ? sockColor : (style.color || "#f6f1e7")} onChange={(event) => update({ color: event.target.value })} className="h-10 w-12 rounded-lg border border-background-300 p-1 cursor-pointer" />
              <input type="text" value={solidSocks ? sockColor : (style.color || "#f6f1e7")} onChange={(event) => isHex(event.target.value) && update({ color: event.target.value })} className="min-w-0 flex-1 rounded-lg border border-background-300 px-3 py-2 text-xs font-mono uppercase" aria-label="Selected zone HEX color" />
            </div>
          </div>

          {!solidSocks && <div>
            <div className="mb-1 flex justify-between text-[11px] font-bold"><span>Opacity</span><span>{Math.round((style.opacity ?? 1) * 100)}%</span></div>
            <input type="range" min="0" max="1" step="0.01" value={style.opacity ?? 1} onChange={(event) => update({ opacity: Number(event.target.value) })} className="w-full accent-primary-600" />
          </div>}

          {solidSocks && (
            <p className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-[11px] font-semibold text-primary-800">
              Socks use one solid color at full opacity. This selection updates the front, back and cuffs together.
            </p>
          )}

          {!solidSocks && <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input type="checkbox" checked={Boolean(style.gradientEnabled)} onChange={(event) => update({ gradientEnabled: event.target.checked })} /> Gradient color
          </label>}
          {!solidSocks && style.gradientEnabled && (
            <div className="flex gap-2">
              <input type="color" value={style.gradientColor || "#ffffff"} onChange={(event) => update({ gradientColor: event.target.value })} className="h-9 w-12 rounded-lg border border-background-300 p-1" />
              <select value={style.gradientDirection || "diagonal"} onChange={(event) => update({ gradientDirection: event.target.value })} className="flex-1 rounded-lg border border-background-300 px-2 text-xs">
                <option value="diagonal">Diagonal</option><option value="vertical">Vertical</option>
              </select>
            </div>
          )}

          {!solidSocks && <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] font-bold">Pattern
              <select value={style.pattern || "none"} onChange={(event) => update({ pattern: event.target.value })} className="mt-1 w-full rounded-lg border border-background-300 px-2 py-2 text-xs font-normal">
                <option value="none">None</option><option value="diagonal">Diagonal stripe</option><option value="checks">Checks</option><option value="dots">Dots</option>
              </select>
            </label>
            <label className="text-[11px] font-bold">Pattern color
              <input type="color" value={style.patternColor || "#ffffff"} onChange={(event) => update({ patternColor: event.target.value })} className="mt-1 h-9 w-full rounded-lg border border-background-300 p-1" />
            </label>
            <label className="text-[11px] font-bold">Border / trim
              <input type="color" value={style.borderColor || "#008c59"} onChange={(event) => update({ borderColor: event.target.value })} className="mt-1 h-9 w-full rounded-lg border border-background-300 p-1" />
            </label>
            <label className="text-[11px] font-bold">Texture
              <select value={style.texture || "fabric"} onChange={(event) => update({ texture: event.target.value })} className="mt-1 w-full rounded-lg border border-background-300 px-2 py-2 text-xs font-normal">
                <option value="fabric">Original fabric</option><option value="mesh">Mesh overlay</option><option value="none">None</option>
              </select>
            </label>
          </div>}

          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-background-200">
            <button type="button" disabled={!canUndo} onClick={onUndo} className="rounded-lg border border-background-300 px-2 py-2 text-[10px] font-bold disabled:opacity-40 cursor-pointer"><i className="ri-arrow-go-back-line" /> Undo</button>
            <button type="button" onClick={() => selectedParent ? parentZones.forEach((item) => onResetZone?.(view, item.id)) : onResetZone?.(view, selected.id)} className="rounded-lg border border-background-300 px-2 py-2 text-[10px] font-bold cursor-pointer">Reset {selectedParent ? "garment" : "zone"}</button>
            <button type="button" onClick={onResetAll} className="rounded-lg border border-accent-300 px-2 py-2 text-[10px] font-bold text-accent-700 cursor-pointer">Reset all</button>
          </div>
        </div>
      )}

      <details className="mt-5 rounded-xl bg-background-100 p-3 text-[11px] text-foreground-600">
        <summary className="font-bold cursor-pointer">Source elements not present</summary>
        <ul className="mt-2 list-disc pl-4 space-y-1">{NO_DETECTED_SOURCE_ELEMENTS.map((label) => <li key={label}>{label}</li>)}</ul>
      </details>
    </div>
  );
}

/**
 * Fit/Kit type + the priced add-on options from spec §4.4/§4.5 — separate
 * from DesignPanel (which stays "what does it look like") so pricing-
 * affecting choices live in one obvious place with their cost shown right
 * next to each option, same as the legacy prototype surfaced "(+$2.00/pr
 * kit)" directly in each dropdown.
 */
export function StudioBackgroundPanel({
  studioBackground = DEFAULT_STUDIO_BACKGROUND,
  setStudioBackground,
}) {
  return (
    <div>
      <h3 aria-label="Studio background" className="text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400 mb-3">
        Studio Background
      </h3>
      <p className="text-xs text-foreground-500 font-label mb-3">
        Change the workspace behind the uniform for clearer editing or presentation. This never
        recolors the garment or production artwork.
      </p>
      <div className="grid grid-cols-1 gap-2 mb-3">
        {STUDIO_BACKGROUND_PRESETS.map((preset) => {
          const selected = studioBackground.toUpperCase() === preset.color.toUpperCase();
          return (
            <button
              key={preset.color}
              type="button"
              onClick={() => setStudioBackground?.(preset.color)}
              className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                selected
                  ? "border-primary-500 bg-primary-50 ring-1 ring-primary-400"
                  : "border-background-300 bg-background-50 hover:border-primary-300"
              }`}
            >
              <span
                className="h-8 w-8 flex-none rounded-lg border border-black/10 shadow-inner"
                style={{ backgroundColor: preset.color }}
                aria-hidden="true"
              />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-foreground-900">{preset.name}</span>
                <span className="block text-[10px] text-foreground-500 font-label">{preset.use}</span>
              </span>
              {selected && <i className="ri-check-line ml-auto text-primary-600" aria-label="Selected" />}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2 mb-2">
        <label className="relative h-10 w-12 flex-none overflow-hidden rounded-lg border border-background-300 cursor-pointer">
          <input
            type="color"
            value={studioBackground}
            onChange={(event) => setStudioBackground?.(event.target.value.toUpperCase())}
            className="absolute -inset-2 h-14 w-16 cursor-pointer"
            aria-label="Custom studio background color"
          />
        </label>
        <input
          key={studioBackground}
          type="text"
          defaultValue={studioBackground}
          onBlur={(event) => {
            const value = event.target.value.toUpperCase();
            if (isStudioHex(value)) setStudioBackground?.(value);
            else event.target.value = studioBackground;
          }}
          aria-label="Studio background HEX color"
          className="min-w-0 flex-1 rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-xs font-semibold uppercase text-foreground-900 focus:border-primary-400 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => setStudioBackground?.(DEFAULT_STUDIO_BACKGROUND)}
          className="rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-xs font-semibold text-foreground-700 hover:bg-background-100 cursor-pointer"
        >
          Reset
        </button>
      </div>
      <p className="mb-6 text-[10px] text-foreground-500 font-label">
        Saved with this design and used throughout the studio preview.
      </p>
    </div>
  );
}

export function OptionsPanel({
  sport,
  fitType, setFitType, kitType, setKitType, logoApplication, setLogoApplication,
  insideCollarMessage, setInsideCollarMessage, insideCollarText, setInsideCollarText,
  insideCollarAttachment, setInsideCollarAttachment,
  extraTeamShirts = [{ size: "M", quantity: 1 }], setExtraTeamShirts,
  section = "all", showFitAlert = true, highlightMissing = false,
}) {
  const showFit = section === "all" || section === "fit" || section === "fitOnly";
  const showPricing = section === "all" || section === "fit" || section === "pricing";
  const showProduction = section === "all" || section === "production";
  const categoryPricing = uniformPricingFor(sport);
  const insideCollarContentMissing = Boolean(
    insideCollarMessage
    && !insideCollarText?.trim()
    && !insideCollarAttachment?.src,
  );

  return (
    <div>
      {showFit && <>
      {showFitAlert && !fitTypeOptions.includes(fitType) && <div id="fit-selection-required" role="alert" className={`mb-2 flex items-center gap-2 rounded-lg border border-accent-400 bg-accent-50 px-2.5 py-1.5 text-accent-950 ${highlightMissing ? "ring-2 ring-accent-300" : ""}`}>
        <i className="ri-error-warning-fill shrink-0 text-sm text-accent-600" aria-hidden="true" />
        <p className="text-xs font-semibold leading-tight">Select a fit to continue to Team roster.</p>
      </div>}
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-semibold text-foreground-800">Fit Type <RequiredIndicator /></span>
        <div data-validation-highlight={highlightMissing && !fitTypeOptions.includes(fitType) ? "true" : undefined} className={`flex gap-2 flex-wrap rounded-lg ${highlightMissing && !fitTypeOptions.includes(fitType) ? "ring-2 ring-accent-300" : ""}`} role="group" aria-label="Fit type (required)">
          {fitTypeOptions.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={fitType === f}
              onClick={() => setFitType(f)}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer transition-all ${
                fitType === f
                  ? "bg-primary-500 text-background-50 border-primary-500 shadow-sm shadow-primary-500/20"
                  : "bg-background-50 text-foreground-700 border-background-300 hover:bg-background-100"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>
      </>}
      {showPricing && <>
      <div>
        <div className="grid grid-cols-2 gap-1.5">
          {kitTypeOptions.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={k === "Full" || kitType === "Shirt"}
              onClick={() => setKitType(k === "Shirt" && kitType !== "Shirt" ? "Shirt" : "Full")}
              className={`min-w-0 px-2.5 py-1.5 text-left text-[11px] rounded-lg border cursor-pointer transition-all ${
                (k === "Full" || kitType === "Shirt")
                  ? "bg-primary-50 text-primary-900 border-primary-500"
                  : "bg-background-50 text-foreground-700 border-background-300 hover:bg-background-100"
              }`}
            >
              <span className="flex items-center justify-between gap-1 font-semibold">{k === "Full" ? categoryPricing.fullLabel : categoryPricing.shirtLabel}{(k === "Full" || kitType === "Shirt") && <i className="ri-check-line" aria-hidden="true" />}</span>
              <span className="mt-0.5 block"><strong className="text-[15px] font-semibold">${(k === "Full" ? categoryPricing.fullPrice : categoryPricing.shirtPrice).toFixed(2)}</strong><span className="ml-1 text-[9px] font-normal opacity-80">{k === "Full" ? "per kit" : sport === "other" ? "per top" : "per shirt"}</span></span>
              {k === "Full" ? (
                <span className="mt-0.5 block text-[9px] font-normal leading-tight opacity-80">
                  <span className="block">{categoryPricing.includes}</span>
                  <span className="block">{categoryPricing.minimumNote || "Team order"} · Min Qnty {minimumFullKitsFor(sport)}</span>
                </span>
              ) : (
                <span className="mt-0.5 block text-[9px] font-normal leading-tight opacity-80">Extra team and supporter {sport === "other" ? "tops" : "jerseys"} use this price</span>
              )}
            </button>
          ))}
        </div>
      </div>
      </>}
      {showProduction && <>
      {section === "all" && <h3 className="text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400 mb-3 pt-2 border-t border-background-200/70">Uniform options</h3>}
      <div className="mb-1.5">
        <p className="mb-1 text-[10px] leading-snug text-foreground-600">
          All prints and logos are sublimated and included.
        </p>
        <label className="flex cursor-pointer items-start gap-1.5 text-[11px] font-semibold text-foreground-800">
          <input type="checkbox" checked={logoApplication === "Embroidery"} onChange={(event) => setLogoApplication(event.target.checked ? "Embroidery" : "Sublimated")} className="mt-0.5 accent-primary-600" />
          <span>Embroidered team logo <span className="font-normal text-foreground-500">(+${ADD_ON_PRICES.logoEmbroidery.toFixed(2)}/kit)</span></span>
        </label>
      </div>

      <div className="mb-1.5">
        <span className="mb-1 block text-[11px] font-semibold text-foreground-800">
          Inside-collar logo or message
          <span className="ml-1 font-normal text-foreground-500">
            (+${ADD_ON_PRICES.insideCollarMessage.toFixed(2)}/kit)
          </span>
        </span>
        <div className="mb-1 flex flex-wrap gap-1.5">
          {["No", "Yes"].map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setInsideCollarMessage(opt === "Yes")}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer transition-all ${
                (opt === "Yes") === insideCollarMessage
                  ? "bg-primary-500 text-background-50 border-primary-500 shadow-sm shadow-primary-500/20"
                  : "bg-background-50 text-foreground-700 border-background-300 hover:bg-background-100"
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
        {insideCollarMessage && (
          <>
          <label className="block text-xs font-semibold text-foreground-800">
            Inside-collar message <span className="text-red-600" aria-hidden="true">*</span>
            <input
              type="text"
              aria-label="Inside-collar message"
              placeholder="Message for the inside collar"
              value={insideCollarText}
              onChange={(e) => setInsideCollarText(e.target.value)}
              aria-invalid={insideCollarContentMissing}
              aria-describedby={insideCollarContentMissing ? "inside-collar-content-warning" : undefined}
              className="mt-1.5 w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm text-foreground-950 placeholder-foreground-400 focus:border-primary-400 focus:outline-none font-label"
            />
          </label>
          <CollarAttachment attachment={insideCollarAttachment} onChange={setInsideCollarAttachment} />
          {insideCollarContentMissing && (
            <p id="inside-collar-content-warning" role="alert" className="mt-2 rounded-lg border border-accent-300 bg-accent-50 px-3 py-2 text-xs font-semibold text-accent-900">
              Enter an inside-collar message or attach a logo/artwork file.
            </p>
          )}
          </>
        )}
      </div>
      </>}
    </div>
  );
}

export function UniformSetupPanel({ designProps, optionsProps, aiOnly = false }) {
  return <div className="studio-uniform-setup flex min-h-fit flex-1 flex-col gap-2">
    <div className="shrink-0 rounded-xl border border-background-300 bg-background-50 p-2 shadow-sm"><OptionsPanel {...optionsProps} section="pricing" /></div>
    <section aria-labelledby="production-extras-title" className="flex min-h-fit flex-1 flex-col overflow-hidden rounded-xl border-2 border-primary-500 bg-background-50 shadow-[0_10px_24px_rgba(0,116,73,.12)]">
      <header className="flex items-center justify-between gap-2 bg-primary-700 px-2.5 py-1.5 text-white">
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white/15"><i className="ri-settings-4-line text-sm" aria-hidden="true" /></span>
          <span>
            <h3 id="production-extras-title" aria-label="Uniform options" className="text-xs font-extrabold leading-tight">Uniform options</h3>
            <span className="block text-[8px] font-medium leading-tight text-white/75">Logo finish and inside-collar customization</span>
          </span>
        </span>
        <span className="shrink-0 rounded-full border border-white/20 bg-white/10 px-2 py-0.5 text-[8px] font-bold uppercase tracking-[0.06em] text-white/90">
          {optionsProps.logoApplication === "Embroidery" ? "Embroidery" : "Sublimation"}{optionsProps.insideCollarMessage ? " + collar" : ""}
        </span>
      </header>
      <div className="flex flex-1 flex-col justify-between gap-3 border-t border-primary-600/20 p-3">
        <DesignPanel {...designProps} hideGarmentColors={aiOnly} />
        <OptionsPanel {...optionsProps} section="production" />
      </div>
    </section>
  </div>;
}

/**
 * Armed-state banner shared by the Text/Logo/Skins panels.
 *
 * Click-to-place is modal — between arming and clicking, the app is waiting
 * on the customer and nothing else will respond normally. Modes that don't
 * announce themselves feel broken, so this says plainly what the studio is
 * waiting for and how to back out.
 */
function ArmedNotice({ label }) {
  return (
    <div className="mb-4 rounded-lg border border-primary-300 bg-primary-50 px-3 py-2.5 flex items-start gap-2">
      <i className="ri-cursor-line text-primary-600 mt-0.5" />
      <span className="text-xs text-primary-800 font-label leading-snug">
        Now click the garment where you want {label}. Press{" "}
        <kbd className="font-semibold">Esc</kbd> to cancel.
      </span>
    </div>
  );
}

export function TextPanel({ onAdd, armed }) {
  return (
    <div>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400 mb-4">
        Text
      </h3>
      {armed && <ArmedNotice label="the text" />}
      <button
        type="button"
        onClick={onAdd}
        className={`w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg text-sm font-semibold cursor-pointer mb-4 transition-colors ${
          armed
            ? "bg-primary-100 text-primary-700 ring-2 ring-primary-400"
            : "bg-primary-500 text-background-50 hover:bg-primary-600"
        }`}
      >
        <i className={armed ? "ri-cursor-line" : "ri-add-line"} />
        {armed ? "Click the garment…" : "Add text"}
      </button>
      <ol className="text-xs text-foreground-600 font-label space-y-1.5 list-decimal list-inside">
        <li>Click <span className="font-semibold">Add text</span>.</li>
        <li>Click the garment — the text appears right there, ready to type.</li>
        <li>Drag it to move · scroll or pull a corner to resize.</li>
      </ol>
    </div>
  );
}

export function LogoPanel({ onUpload, armed }) {
  return (
    <div>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400 mb-4">
        Logo
      </h3>
      {armed && <ArmedNotice label="the logo" />}
      <label
        className={`flex flex-col items-center justify-center gap-2 w-full py-8 rounded-lg border-2 border-dashed cursor-pointer transition-colors text-center mb-4 ${
          armed
            ? "border-primary-400 bg-primary-50/40"
            : "border-background-300 hover:border-primary-400"
        }`}
      >
        <i className="ri-image-add-line text-2xl text-foreground-400" />
        <span className="text-xs text-foreground-600 font-label px-4">
          Click to upload a transparent PNG or SVG
        </span>
        <input type="file" accept="image/*" className="hidden" onChange={onUpload} />
      </label>
      <ol className="text-xs text-foreground-600 font-label space-y-1.5 list-decimal list-inside mb-3">
        <li>Upload your file.</li>
        <li>Click the garment — the logo lands exactly there.</li>
        <li>Drag it to move · scroll or pull a corner to resize.</li>
      </ol>
      <p className="text-[11px] text-foreground-500 font-label">
        Transparent PNG or SVG prints cleanest — a white box behind the artwork will be printed
        too. Around 1000&nbsp;&times;&nbsp;1000px or larger keeps it sharp. Upload again or duplicate
        a selected layer to add as many logos and artwork elements as needed.
      </p>
    </div>
  );
}

const BACKGROUND_REMOVAL_MODULE_URL =
  "https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm";

const readImageAsDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error("The selected image could not be read."));
  reader.readAsDataURL(file);
});

export async function removeImageBackground(file, onProgress) {
  // Keep the large AI model out of the main Uniform Studio bundle. IMG.LY's
  // browser package and model are loaded only when the customer uses this
  // tool, and the source image never leaves their device.
  const { removeBackground } = await import(
    /* @vite-ignore */ BACKGROUND_REMOVAL_MODULE_URL
  );
  return removeBackground(file, {
    progress: (_key, current, total) => {
      if (total > 0) onProgress?.(Math.round((current / total) * 100));
    },
  });
}

export function BackgroundRemovalPanel({ onPlace, processor = removeImageBackground, canDownload = false }) {
  const { isAuthenticated } = useAuth();
  const mayDownload = isAuthenticated && canDownload;
  const [sourceFile, setSourceFile] = useState(null);
  const [sourcePreview, setSourcePreview] = useState("");
  const [resultFile, setResultFile] = useState(null);
  const [resultPreview, setResultPreview] = useState("");
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");

  const chooseImage = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Choose a PNG, JPEG or WebP image.");
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setError("Choose an image smaller than 12 MB.");
      return;
    }
    setError("");
    setStatus("idle");
    setProgress(0);
    setResultFile(null);
    setResultPreview("");
    setSourceFile(file);
    try {
      setSourcePreview(await readImageAsDataUrl(file));
    } catch (nextError) {
      setError(nextError.message);
    }
  };

  const processImage = async () => {
    if (!sourceFile) return;
    setStatus("processing");
    setProgress(1);
    setError("");
    try {
      const transparentBlob = await processor(sourceFile, setProgress);
      const baseName = sourceFile.name.replace(/\.[^.]+$/, "") || "artwork";
      const transparentFile = new File(
        [transparentBlob],
        `${baseName}-transparent.png`,
        { type: "image/png" },
      );
      setResultFile(transparentFile);
      setResultPreview(await readImageAsDataUrl(transparentFile));
      setProgress(100);
      setStatus("complete");
    } catch (nextError) {
      setStatus("error");
      setError(nextError?.message || "The background could not be removed. Please try another image.");
    }
  };

  const downloadTransparentFile = () => {
    if (!resultFile || !mayDownload) return;
    const url = URL.createObjectURL(resultFile);
    const link = document.createElement("a");
    link.href = url;
    link.download = resultFile.name || "transparent-artwork.png";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400">
        Background remover
      </h3>
      <p className="mb-4 text-xs leading-relaxed text-foreground-600">
        Turn a regular photo or logo into transparent artwork. Processing happens on this device.
      </p>

      <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-background-300 px-4 py-6 text-center transition hover:border-primary-400 hover:bg-primary-50/50">
        <i className="ri-image-add-line text-2xl text-primary-700" aria-hidden="true" />
        <span className="text-xs font-semibold text-foreground-700">
          {sourceFile ? "Choose a different image" : "Upload a regular image"}
        </span>
        <span className="text-[10px] text-foreground-400">PNG, JPEG or WebP · up to 12 MB</span>
        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={chooseImage} />
      </label>

      {sourcePreview && (
        <div className="mt-4 grid grid-cols-2 gap-2" aria-label="Background removal preview">
          <figure>
            <div className="aspect-square overflow-hidden rounded-lg border border-background-300 bg-white p-2">
              <img src={sourcePreview} alt="Original upload" className="h-full w-full object-contain" />
            </div>
            <figcaption className="mt-1 text-center text-[9px] font-bold uppercase tracking-wide text-foreground-400">Original</figcaption>
          </figure>
          <figure>
            <div className="aspect-square overflow-hidden rounded-lg border border-background-300 bg-[linear-gradient(45deg,#e8e5dc_25%,transparent_25%),linear-gradient(-45deg,#e8e5dc_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#e8e5dc_75%),linear-gradient(-45deg,transparent_75%,#e8e5dc_75%)] bg-[length:16px_16px] p-2">
              {resultPreview ? (
                <img src={resultPreview} alt="Transparent result" className="h-full w-full object-contain" />
              ) : (
                <div className="flex h-full items-center justify-center text-center text-[10px] text-foreground-400">Transparent result</div>
              )}
            </div>
            <figcaption className="mt-1 text-center text-[9px] font-bold uppercase tracking-wide text-foreground-400">Transparent</figcaption>
          </figure>
        </div>
      )}

      {status === "processing" && (
        <div className="mt-4" role="status" aria-live="polite">
          <div className="mb-1 flex justify-between text-[10px] font-semibold text-foreground-500"><span>Removing background…</span><span>{progress}%</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-background-200"><div className="h-full rounded-full bg-primary-600 transition-all" style={{ width: `${progress}%` }} /></div>
        </div>
      )}
      {error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          disabled={!sourceFile || status === "processing"}
          onClick={processImage}
          className="flex-1 cursor-pointer rounded-lg border border-primary-600 px-3 py-2.5 text-xs font-bold text-primary-700 transition hover:bg-primary-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <i className="ri-eraser-line mr-1.5" aria-hidden="true" />
          {resultFile ? "Remove again" : "Remove background"}
        </button>
        {resultFile && (
          <button
            type="button"
            onClick={downloadTransparentFile}
            disabled={!mayDownload}
            className="flex-1 cursor-pointer rounded-lg bg-primary-600 px-3 py-2.5 text-xs font-bold text-white transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <i className="ri-download-2-line mr-1.5" aria-hidden="true" /> Download PNG
          </button>
        )}
        {resultFile && onPlace && (
          <button
            type="button"
            onClick={() => onPlace(resultFile)}
            className="flex-1 cursor-pointer rounded-lg bg-primary-700 px-3 py-2.5 text-xs font-bold text-white transition hover:bg-primary-800"
          >
            <i className="ri-cursor-line mr-1.5" aria-hidden="true" /> Place on uniform
          </button>
        )}
      </div>
      {resultFile && <p className="mt-3 text-[10px] leading-relaxed text-foreground-500">{mayDownload ? "Download your transparent PNG." : "Sign in and complete payment to unlock image downloads."}</p>}
    </div>
  );
}

const AI_STYLES = [
  "Modern & Bold",
  "Classic & Clean",
  "Minimal & Elegant",
  "Retro & Vintage",
  "Street & Edgy",
];

const AI_COLOR_LABELS = {
  body: "Shirt body",
  sleeve: "Sleeves",
  collar: "Collar",
  shorts: "Shorts",
  socks: "Socks",
  shirtStrip: "Shirt ends",
  sleeveStrip: "Sleeve ends",
  shortsStrip: "Shorts ends",
};

function prepareAIReferenceImage(file) {
  return new Promise((resolve, reject) => {
    if (file?.size > 10 * 1024 * 1024) {
      reject(new Error("Reference images must be 10 MB or smaller."));
      return;
    }
    if (!file || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      reject(new Error("Choose a PNG, JPEG or WebP reference image."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("The reference image could not be read."));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("The reference image could not be opened."));
      image.onload = () => {
        const maxDimension = 2048;
        const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new Error("The reference image could not be prepared."));
          return;
        }
        if (file.type === "image/jpeg") {
          context.fillStyle = "#FFFFFF";
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const outputType = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
        resolve({
          src: canvas.toDataURL(outputType, outputType === "image/jpeg" ? 0.94 : undefined),
          name: file.name || "Uniform inspiration",
        });
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

const templateReferenceCache = new Map();

async function loadTemplateReference(src) {
  if (!src) return "";
  if (templateReferenceCache.has(src)) return templateReferenceCache.get(src);
  const pending = fetch(src)
    .then((response) => {
      if (!response.ok) throw new Error("Template image unavailable");
      return response.blob();
    })
    .then((blob) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => reject(reader.error || new Error("Template image unavailable"));
      reader.readAsDataURL(blob);
    }))
    .catch(() => "");
  templateReferenceCache.set(src, pending);
  return pending;
}

export function AIArtworkPanel({
  draftStorage,
  sport,
  templateName = "",
  templateDescription = "",
  templateImage = "",
  colors,
  collar,
  sleeve,
  collarOptions = [],
  sleeveOptions = [],
  currentPatternKey = "none",
  uniformPlan,
  onUniformPlanChange,
  onReferenceChange,
  onModeChange,
  onPlace,
  onApplyUniform,
  onUndoUniform,
  canUndoUniform = false,
  hasExistingArtwork = false,
  composerVariant = "unified",
  allowFileActions = true,
  toolbarTarget: externalToolbarTarget,
  onOpenTools,
  onGeneratingChange,
  aiVersions = [],
  onRestoreAIVersion,
  onCompareVersions,
  comparisonActive = false,
  onSaveDesign,
  onOpenBackgroundRemoval,
  onSecurityContextChange,
  onCompleteOrder,
}) {
  const [mode, setMode] = useState("uniform");
  const [brandName, setBrandName] = useState("");
  const [brief, setBrief] = useState("");
  const [style, setStyle] = useState(AI_STYLES[0]);
  const [connection, setConnection] = useState("checking");
  const [generating, setGenerating] = useState(false);
  const [preview, setPreview] = useState(null);
  const [reference, setReference] = useState(null);
  const [applied, setApplied] = useState(false);
  const [refinementBrief, setRefinementBrief] = useState("");
  const [locks, setLocks] = useState({ collar: false, sleeve: false, colors: false, pattern: false, artwork: hasExistingArtwork });
  const [promptHistory, setPromptHistory] = useState([]);
  const [archivedPrompts, setArchivedPrompts] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [promptToolbarTarget, setPromptToolbarTarget] = useState(null);
  const { isAuthenticated } = useAuth();
  const [error, setError] = useState("");
  const [renderTier, setRenderTier] = useState("preview");
  const [securityContext, setSecurityContext] = useState(null);
  const [securityLoading, setSecurityLoading] = useState(true);
  const [securityError, setSecurityError] = useState("");
  const [setupAttempt, setSetupAttempt] = useState(0);
  const lastRequestRef = useRef(null);
  const [generationPhase, setGenerationPhase] = useState("");
  const generationControllerRef = useRef(null);
  const historySyncRef = useRef("");
  const allDesignControlsLocked = locks.collar && locks.sleeve && locks.colors && locks.pattern;
  const lockedControlCount = Object.values(locks).filter(Boolean).length;
  const activePrompt = mode === "uniform" && uniformPlan ? refinementBrief : brief;
  const promptHistoryKey = `connect767-ai-prompt-history:${sport || "uniform"}`;
  const promptArchiveKey = `connect767-ai-prompt-archive:${sport || "uniform"}`;

  useEffect(() => {
    onGeneratingChange?.(generating);
  }, [generating, onGeneratingChange]);

  useEffect(() => {
    let active = true;
    setSecurityLoading(true);
    setSecurityError("");
    initializeDesignSecurity({ sport, title: templateName || `${sport || "Uniform"} design` })
      .then((context) => {
        if (!active) return;
        setSecurityContext(context);
        onSecurityContextChange?.(context);
        setSecurityLoading(false);
      })
      .catch((securityError) => {
        if (!active) return;
        setSecurityContext(null);
        onSecurityContextChange?.(null);
        setSecurityLoading(false);
        setSecurityError(securityError.name === "AbortError" ? "The usage check timed out. Please retry." : securityError.message || "AI usage is unavailable. Please retry.");
      });
    return () => { active = false; };
  }, [sport, templateName, onSecurityContextChange, setupAttempt, isAuthenticated]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    setConnection("checking");
    Promise.all(["/api/generate-design", "/api/generate-uniform-design"].map(async (url) => {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error("AI service unavailable");
      return response.json();
    }))
      .then((statuses) => {
        if (active) setConnection(statuses.every((status) => status.configured) ? "connected" : "unavailable");
      })
      .catch(() => { if (active) setConnection("unavailable"); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [setupAttempt]);

  const updateSecurityQuota = (payload) => {
    if (!payload || typeof payload.remaining !== "number") return;
    setSecurityContext((current) => {
      const next = {
        ...current, remaining: payload.remaining, limit: payload.limit ?? current?.limit,
        ...(typeof payload.downloadUnlocked === "boolean" ? { downloadUnlocked: payload.downloadUnlocked } : {}),
        ...(Array.isArray(payload.projectFiles) ? { projectFiles: payload.projectFiles } : {}),
      };
      onSecurityContextChange?.(next);
      return next;
    });
  };

  const refreshSecurityQuota = async () => {
    if (!securityContext?.projectId) return;
    try {
      updateSecurityQuota(await refreshDesignSecurity(securityContext.projectId));
    } catch {
      // Retain the last verified allowance if the status service is unavailable.
    }
  };

  const securityErrorMessage = (responsePayload, fallback) => {
    if (responsePayload?.requiresAccount) {
      return responsePayload.error || responsePayload.message || "Sign in or create an account before using AI design tools.";
    }
    return responsePayload?.error || responsePayload?.message || fallback;
  };

  const downloadSecuredDesign = async () => {
    if (!isAuthenticated || securityContext?.authenticated !== true) {
      setError("Sign in to download your purchased design.");
      return;
    }
    if (!securityContext?.downloadUnlocked) {
      onCompleteOrder?.();
      return;
    }
    try {
      await downloadProductionPackage(securityContext.projectId);
    } catch (downloadError) {
      setError(downloadError.message || "The production package could not be downloaded.");
    } finally {
      await refreshSecurityQuota();
    }
  };

  useEffect(() => {
    if (hasExistingArtwork) {
      setLocks((current) => current.artwork ? current : { ...current, artwork: true });
    }
  }, [hasExistingArtwork]);

  useEffect(() => {
    try {
      const saved = JSON.parse(draftStorage.getItem(promptHistoryKey) || "[]");
      setPromptHistory(Array.isArray(saved) ? saved.slice(0, 30) : []);
    } catch {
      setPromptHistory([]);
    }
  }, [draftStorage, promptHistoryKey]);

  useEffect(() => {
    try {
      const saved = JSON.parse(draftStorage.getItem(promptArchiveKey) || "[]");
      setArchivedPrompts(Array.isArray(saved) ? saved.slice(0, 70) : []);
    } catch {
      setArchivedPrompts([]);
    }
  }, [draftStorage, promptArchiveKey]);

  useEffect(() => {
    const projectId = securityContext?.projectId;
    if (!securityContext?.authenticated || !projectId || historySyncRef.current === projectId) return;
    historySyncRef.current = projectId;
    let active = true;
    const localCurrent = (() => {
      try { return JSON.parse(draftStorage.getItem(promptHistoryKey) || "[]"); } catch { return []; }
    })();
    const localArchived = (() => {
      try { return JSON.parse(draftStorage.getItem(promptArchiveKey) || "[]"); } catch { return []; }
    })();
    loadDesignHistory(projectId)
      .then(async (history) => {
        if (!active || !history) return;
        const serverHasHistory = history.current?.length || history.archived?.length;
        const localHasHistory = localCurrent.length || localArchived.length;
        const resolved = !serverHasHistory && localHasHistory
          ? await importDesignHistory(projectId, localCurrent, localArchived)
          : history;
        if (!active || !resolved) return;
        setPromptHistory(Array.isArray(resolved.current) ? resolved.current.slice(0, 30) : []);
        setArchivedPrompts(Array.isArray(resolved.archived) ? resolved.archived.slice(0, 70) : []);
      })
      .catch(() => {
        historySyncRef.current = "";
        /* Browser history remains available if account sync is temporarily offline. */
      });
    return () => { active = false; };
  }, [securityContext?.authenticated, securityContext?.projectId, draftStorage, promptHistoryKey, promptArchiveKey]);

  const savePrompt = ({ prompt, promptMode, kind, name, promptStyle, response }) => {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      prompt,
      mode: promptMode,
      kind,
      brandName: name,
      style: promptStyle,
      response,
      createdAt: new Date().toISOString(),
    };
    setPromptHistory((current) => {
      const next = [entry, ...current].slice(0, 30);
      try { draftStorage.setItem(promptHistoryKey, JSON.stringify(next)); } catch { /* storage unavailable */ }
      return next;
    });
    if (securityContext?.authenticated && securityContext.projectId) {
      saveDesignHistoryEntry(securityContext.projectId, entry).catch(() => { /* Local history is the offline fallback. */ });
    }
    setHistoryOpen(true);
  };

  const clearPromptHistory = () => {
    setPromptHistory([]);
    setArchivedPrompts([]);
    try { draftStorage.removeItem(promptHistoryKey); } catch { /* storage unavailable */ }
    try { draftStorage.removeItem(promptArchiveKey); } catch { /* storage unavailable */ }
    if (securityContext?.authenticated && securityContext.projectId) {
      clearDesignHistory(securityContext.projectId).catch(() => { /* Local history has already been cleared. */ });
    }
  };

  const reusePrompt = (entry) => {
    setMode(entry.mode);
    onModeChange?.(entry.mode);
    setBrandName(entry.brandName || "");
    setStyle(entry.style || AI_STYLES[0]);
    if (entry.mode === "uniform" && uniformPlan) setRefinementBrief(entry.prompt);
    else setBrief(entry.prompt);
  };

  const generateArtwork = async (requestedTier = renderTier, promptOverride = "") => {
    const artworkBrief = String(promptOverride || brief).trim();
    if (!isAuthenticated || securityContext?.authenticated !== true || !artworkBrief || !securityContext?.projectId || Number(securityContext.remaining) <= 0 || connection !== "connected") return;
    const requestId = newAIRequestId();
    const effectiveBrandName = brandName.trim() || "Team artwork";
    setGenerating(true);
    setGenerationPhase(requestedTier === "proof" ? "Rendering final artwork proof…" : "Creating a fast artwork preview…");
    setError("");
    setPreview(null);
    generationControllerRef.current?.abort();
    generationControllerRef.current = new AbortController();
    try {
      const response = await fetch("/api/generate-design", {
        method: "POST",
        headers: aiSecurityHeaders(securityContext, requestId),
        signal: generationControllerRef.current.signal,
        body: JSON.stringify({
          productType: "Jersey",
          style,
          brandName: effectiveBrandName,
          primaryColor: colors.body,
          secondaryColor: colors.shirtStrip,
          notes: artworkBrief,
          generationMode: "artwork",
          renderTier: requestedTier,
          sport,
          projectId: securityContext.projectId,
          aiOperation: "artwork",
        }),
      });
      const data = await response.json();
      updateSecurityQuota(data);
      if (!response.ok || !data.b64) throw new Error(securityErrorMessage(data, "AI generation failed."));
      setPreview({
        src: `data:${data.mimeType || "image/png"};base64,${data.b64}`,
        name: `${effectiveBrandName} AI artwork`,
        projectFileId: data.projectFileId,
        previewOnly: data.previewOnly !== false,
        watermarked: Boolean(data.watermarked),
      });
      savePrompt({
        prompt: artworkBrief,
        promptMode: "artwork",
        kind: "Artwork",
        name: effectiveBrandName,
        promptStyle: style,
        response: "Your transparent artwork is ready to preview and place on the uniform.",
      });
    } catch (generationError) {
      if (generationError.name !== "AbortError") setError(generationError.message || "AI generation failed.");
    } finally {
      await refreshSecurityQuota();
      setGenerating(false);
      setGenerationPhase("");
      generationControllerRef.current = null;
    }
  };

  const generateUniform = async (revision = "", requestedTier = renderTier, promptOverride = "") => {
    const refinement = typeof revision === "string" ? revision.trim() : "";
    const promptKind = refinement ? "Refinement" : uniformPlan ? "Variation" : "Initial";
    const effectiveBrandName = brandName.trim() || uniformPlan?.name || "Team uniform";
    const effectiveBrief = String(promptOverride || brief).trim() || uniformPlan?.summary || "Preserve the current uniform direction.";
    if (!isAuthenticated || securityContext?.authenticated !== true || !effectiveBrandName || (!effectiveBrief && !refinement) || !securityContext?.projectId || Number(securityContext.remaining) <= 0 || connection !== "connected") return;
    const requestId = newAIRequestId();
    const securityHeaders = aiSecurityHeaders(securityContext, requestId);
    const aiOperation = refinement ? "refinement" : uniformPlan ? "variation" : "generation";
    const userPrompt = refinement || String(promptOverride || brief).trim();
    const includeSocks = basketballSocksRequested(userPrompt, uniformPlan?.includeSocks === true);
    const existingConcept = refinement ? uniformPlan?.conceptImage?.src || "" : "";
    const currentDesign = uniformPlan || { collar, sleeve, colors, pattern: { key: currentPatternKey } };
    setGenerating(true);
    setGenerationPhase("Preparing the editable uniform plan…");
    setError("");
    generationControllerRef.current?.abort();
    generationControllerRef.current = new AbortController();
    setApplied(false);
    try {
      const templateReference = !existingConcept && !reference?.src
        ? await loadTemplateReference(templateImage)
        : "";
      const designReference = existingConcept || reference?.src || templateReference;
      const templateDirection = templateName
        ? `Use the ${templateName} ${sport} template as the garment-cut foundation${templateDescription ? `: ${templateDescription}` : "."}`
        : "";
      const response = await fetch("/api/generate-uniform-design", {
        method: "POST",
        headers: securityHeaders,
        signal: generationControllerRef.current.signal,
        body: JSON.stringify({
          sport,
          style,
          brandName: effectiveBrandName,
          userPrompt,
          includeSocks,
          brief: refinement
            ? `Revision request: ${refinement}\nPreserve every part of the current concept that is not explicitly changed. Original direction: ${effectiveBrief}`
            : [templateDirection, effectiveBrief].filter(Boolean).join(" "),
          collarOptions,
          sleeveOptions: sleeveOptions?.length ? sleeveOptions : ["Sleeveless"],
          current: {
            collar: currentDesign.collar || collar,
            sleeve: currentDesign.sleeve || sleeve,
            colors: currentDesign.colors || colors,
            patternKey: currentDesign.pattern?.key || currentPatternKey,
          },
          locks,
          referenceImage: designReference,
          projectId: securityContext.projectId,
          aiOperation,
        }),
      });
      const data = await response.json();
      updateSecurityQuota(data);
      if (!response.ok || !data.plan) throw new Error(securityErrorMessage(data, "AI uniform design failed."));
      const plan = data.plan;
      setGenerationPhase(requestedTier === "proof" ? "Rendering the high-quality final proof…" : "Rendering a fast uniform preview…");
      const artworkElement = plan.productionElements?.find((element) => element.kind === "artwork");
      const productionPlacementSummary = (plan.productionElements || []).length
        ? plan.productionElements.map((element) => (
            `${element.kind} ${JSON.stringify(element.content)} in ${element.layout || "single-line"} layout on ${element.view} at ${element.x}% x ${element.y}%`
          )).join("; ")
        : "No text, number, crest, logo or sponsor placements.";
      const conceptRequest = fetch("/api/generate-design", {
        method: "POST",
        headers: securityHeaders,
        signal: generationControllerRef.current.signal,
        body: JSON.stringify({
          productType: "Jersey",
          style,
          brandName: effectiveBrandName,
          primaryColor: plan.colors.body,
          secondaryColor: plan.colors.shirtStrip,
          generationMode: "uniform",
          userPrompt,
          includeSocks,
          renderTier: requestedTier,
          sport,
          notes: [
            templateDirection,
            refinement ? `Revise the supplied existing uniform image: ${refinement}` : brief.trim(),
            `Design plan: ${plan.summary}`,
            `Collar: ${plan.collar}. Sleeves: ${plan.sleeve}.`,
            `Exact zone colors: body ${plan.colors.body}, sleeves ${plan.colors.sleeve}, collar ${plan.colors.collar}, shorts ${plan.colors.shorts}, ${sport === "Basketball" && !includeSocks ? "" : `socks ${plan.colors.socks}, `}shirt trim ${plan.colors.shirtStrip}, sleeve trim ${plan.colors.sleeveStrip}, shorts trim ${plan.colors.shortsStrip}.`,
            sport === "Basketball" ? basketballKitRule(includeSocks) : "",
            sport === "soccer"
              ? "Soccer socks must remain one uninterrupted solid base colour from cuff to toe and must have exactly three separate horizontal stripes confined to the top near the knee, with visible base-colour gaps between stripes. All three stripes must use the same single solid stripe colour. Do not create a contrasting solid-colour cuff or place logos, text, numbers, patterns, gradients or other artwork on socks."
              : "Keep any socks production-friendly and free of logos, text or other artwork.",
            plan.pattern?.enabled
              ? `Pattern: ${plan.pattern.key}, applied to ${plan.pattern.view}.`
              : "Pattern: clean solid-color design with no decorative pattern.",
            `Editable Front / Side / Back placement map: ${productionPlacementSummary}`,
          ].join(" "),
          referenceImage: designReference,
          projectId: securityContext.projectId,
          aiOperation,
        }),
      });
      const artworkRequest = artworkElement
        ? fetch("/api/generate-design", {
            method: "POST",
            headers: securityHeaders,
            signal: generationControllerRef.current.signal,
            body: JSON.stringify({
              productType: "Jersey",
              style,
              brandName: effectiveBrandName,
              primaryColor: plan.colors.body,
              secondaryColor: plan.colors.shirtStrip,
              generationMode: "artwork",
              renderTier: requestedTier,
              sport,
              notes: artworkElement.content,
              projectId: securityContext.projectId,
              aiOperation,
              settleRequest: false,
            }),
          })
        : Promise.resolve(null);
      const [conceptResponse, artworkResponse] = await Promise.all([conceptRequest, artworkRequest]);
      const conceptData = await conceptResponse.json();
      updateSecurityQuota(conceptData);
      if (!conceptResponse.ok || !conceptData.b64) {
        throw new Error(securityErrorMessage(conceptData, "The editable design was created, but its full-uniform preview could not be rendered."));
      }
      let productionElements = plan.productionElements || [];
      if (artworkResponse) {
        const artworkData = await artworkResponse.json();
        updateSecurityQuota(artworkData);
        if (!artworkResponse.ok || !artworkData.b64) {
          throw new Error(securityErrorMessage(artworkData, "The uniform was created, but its editable crest could not be rendered."));
        }
        let artworkAttached = false;
        productionElements = productionElements.map((element) => {
          if (element.kind !== "artwork" || artworkAttached) return element;
          artworkAttached = true;
          return {
            ...element,
            src: `data:${artworkData.mimeType || "image/png"};base64,${artworkData.b64}`,
            name: `${effectiveBrandName} production artwork`,
          };
        });
      }
      const rawConceptSrc = `data:${conceptData.mimeType || "image/png"};base64,${conceptData.b64}`;
      onUniformPlanChange?.({
        ...plan,
        productionElements,
        conceptImage: {
          src: rawConceptSrc,
          name: `${plan.name} full uniform concept`,
          size: conceptData.size,
          quality: conceptData.quality,
          renderTier: conceptData.renderTier,
          backgroundBranding: "connect767-generated-background-v1",
          projectFileId: conceptData.projectFileId,
          previewOnly: conceptData.previewOnly !== false,
          watermarked: Boolean(conceptData.watermarked),
        },
      });
      savePrompt({
        prompt: refinement || effectiveBrief,
        promptMode: "uniform",
        kind: promptKind,
        name: effectiveBrandName,
        promptStyle: style,
        response: plan.summary || `${plan.name} is ready to review in the 2D view.`,
      });
      if (refinement) setRefinementBrief("");
    } catch (generationError) {
      if (generationError.name !== "AbortError") setError(generationError.message || "AI uniform design failed.");
    } finally {
      await refreshSecurityQuota();
      setGenerating(false);
      setGenerationPhase("");
      generationControllerRef.current = null;
    }
  };

  const generateDesign = (requestedTier = renderTier) => {
    setRenderTier(requestedTier);
    if (mode === "uniform") return generateUniform("", requestedTier);
    return generateArtwork(requestedTier);
  };
  const toggleLock = (key) => setLocks((current) => ({ ...current, [key]: !current[key] }));

  const applyUniform = () => {
    if (!uniformPlan) return;
    onApplyUniform?.(uniformPlan);
    setApplied(true);
  };

  const acceptReferenceFile = async (file) => {
    if (!file) return;
    setError("");
    try {
      const preparedReference = await prepareAIReferenceImage(file);
      setReference(preparedReference);
      onReferenceChange?.(preparedReference);
      onUniformPlanChange?.(null);
      setApplied(false);
    } catch (referenceError) {
      setError(referenceError.message || "The reference image could not be prepared.");
    }
  };

  const chooseReference = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    await acceptReferenceFile(file);
  };

  const stopGenerating = () => {
    generationControllerRef.current?.abort();
    generationControllerRef.current = null;
    setGenerating(false);
    setGenerationPhase("");
  };

  const startNewChat = () => {
    stopGenerating();
    if (promptHistory.length) {
      setArchivedPrompts((current) => {
        const next = [...promptHistory, ...current].slice(0, 70);
        try { draftStorage.setItem(promptArchiveKey, JSON.stringify(next)); } catch { /* storage unavailable */ }
        return next;
      });
      setPromptHistory([]);
      try { draftStorage.removeItem(promptHistoryKey); } catch { /* storage unavailable */ }
    }
    if (securityContext?.authenticated && securityContext.projectId) {
      startDesignConversation(securityContext.projectId, `${sport || "Uniform"} design`).catch(() => { /* Continue with a local chat if sync is offline. */ });
    }
    setBrandName("");
    setBrief("");
    setRefinementBrief("");
    setReference(null);
    setPreview(null);
    setApplied(false);
    setError("");
    onUniformPlanChange?.(null);
  };

  const clearCurrentDesign = () => {
    stopGenerating();
    setRefinementBrief("");
    setReference(null);
    setPreview(null);
    setApplied(false);
    setError("");
    onUniformPlanChange?.(null);
  };

  const downloadPromptHistory = () => {
    const entries = [...promptHistory, ...archivedPrompts]
      .sort((left, right) => new Date(left.createdAt) - new Date(right.createdAt));
    if (!entries.length) return;
    const transcript = entries.map((entry, index) => {
      const response = typeof entry.response === "string"
        ? entry.response
        : JSON.stringify(entry.response || "", null, 2);
      return [
        `Prompt ${index + 1} · ${entry.kind || "AI design"}`,
        `Date: ${entry.createdAt || "Unknown"}`,
        `Mode: ${entry.mode || "uniform"}`,
        `Style: ${entry.style || "Not specified"}`,
        "",
        "User prompt:",
        entry.prompt || "",
        "",
        "AI response:",
        response,
      ].join("\n");
    }).join("\n\n---\n\n");
    const blob = new Blob([`Connect767 AI prompt history · ${sport || "Uniform"}\n\n${transcript}\n`], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `connect767-${String(sport || "uniform").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-ai-prompts.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const preservationControls = mode === "uniform" ? (
    <details className="group overflow-hidden rounded-xl border border-background-200 bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-3">
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-background-100 text-foreground-600"><i className="ri-lock-line" /></span>
          <span className="min-w-0">
            <strong className="block text-[11px] text-foreground-800">Control what AI can change</strong>
            <span className="block text-[9px] text-foreground-400">{lockedControlCount} of 5 details preserved</span>
          </span>
        </span>
        <i className="ri-arrow-down-s-line text-foreground-400 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-background-200 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[9px] leading-relaxed text-foreground-400">Check only what AI must preserve in the next result.</p>
          <button
            type="button"
            onClick={() => setLocks((current) => ({ ...current, collar: false, sleeve: false, colors: false, pattern: false }))}
            className="shrink-0 cursor-pointer text-[9px] font-bold text-primary-700 hover:text-primary-900"
          >
            Unlock all
          </button>
        </div>
        {allDesignControlsLocked && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] leading-relaxed text-amber-800">
            <strong className="block">The complete design is locked.</strong>
            Unlock at least one visual setting to create a visible change.
          </div>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2">
          {[
            ["collar", "Collar"],
            ["sleeve", "Sleeve length"],
            ["colors", "All colors"],
            ["pattern", "Pattern"],
            ["artwork", "Existing artwork"],
          ].map(([key, label]) => (
            <label key={key} className="flex cursor-pointer items-center gap-2 rounded-lg bg-background-100 px-2.5 py-2 text-[10px] font-semibold text-foreground-600">
              <input type="checkbox" checked={locks[key]} onChange={() => toggleLock(key)} className="accent-primary-700" />
              {label}
            </label>
          ))}
        </div>
      </div>
    </details>
  ) : null;

  if (composerVariant === "unified") {
    const isRefinement = mode === "uniform" && Boolean(uniformPlan);
    const canSend = connection === "connected"
      && !securityLoading
      && Boolean(securityContext?.projectId)
      && Number(securityContext?.remaining ?? 0) > 0
      && Boolean(activePrompt.trim())
      && !(mode === "uniform" && allDesignControlsLocked);
    const changeMode = (nextMode) => {
      setMode(nextMode);
      onModeChange?.(nextMode);
      setError("");
    };
    const sendPrompt = (requestedTier = "preview", requestedMode = mode, promptOverride = activePrompt) => {
      if (!canSend || generating) return;
      lastRequestRef.current = { requestedTier, requestedMode, promptOverride };
      setRenderTier(requestedTier);
      if (requestedMode === "artwork") {
        if (mode !== "artwork") {
          setMode("artwork");
          onModeChange?.("artwork");
        }
        generateArtwork(requestedTier, promptOverride);
        return;
      }
      if (mode !== "uniform") {
        setMode("uniform");
        onModeChange?.("uniform");
      }
      if (uniformPlan) generateUniform(promptOverride, requestedTier);
      else generateUniform("", requestedTier, promptOverride);
    };

    return (
      <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
        {!externalToolbarTarget && <div className="ai-panel-toolbar relative z-20 flex-shrink-0 overflow-visible border-b border-white/10 bg-[#11140f] px-2 py-2">
          <div ref={setPromptToolbarTarget} className="w-full" aria-label="AI prompt tools" />
        </div>}
        <AIUniformComposer
        allowFileActions={allowFileActions}
        onOpenTools={onOpenTools}
        sport={sport}
        mode={mode}
        onModeChange={changeMode}
        connection={connection}
        brandName={brandName}
        onBrandNameChange={setBrandName}
        prompt={activePrompt}
        onPromptChange={isRefinement ? setRefinementBrief : setBrief}
        isRefinement={isRefinement}
        generating={generating}
        generationPhase={generationPhase}
        renderTier={renderTier}
        canSend={canSend}
        canGenerate={Boolean(securityContext?.projectId) && Number(securityContext?.remaining) > 0}
        onSend={sendPrompt}
        onStop={stopGenerating}
        style={style}
        styles={AI_STYLES}
        onStyleChange={setStyle}
        reference={reference}
        onReferenceFile={acceptReferenceFile}
        onRemoveReference={() => { setReference(null); onReferenceChange?.(null); onUniformPlanChange?.(null); }}
        promptHistory={promptHistory}
        historyEntries={[...promptHistory, ...archivedPrompts]}
        onReusePrompt={reusePrompt}
        onClearHistory={clearPromptHistory}
        error={error}
        onRetry={() => {
          const request = lastRequestRef.current;
          if (!request || !securityContext?.projectId || generating || Number(securityContext.remaining) <= 0) return;
          if (request.requestedMode === "artwork") generateArtwork(request.requestedTier, request.promptOverride);
          else generateUniform(uniformPlan ? request.promptOverride : "", request.requestedTier, request.promptOverride);
        }}
        uniformPlan={uniformPlan}
        applied={applied}
        onApplyUniform={applyUniform}
        artworkPreview={preview}
        onPlaceArtwork={onPlace}
        onClearArtwork={() => setPreview(null)}
        preservationControls={preservationControls}
        canUndo={canUndoUniform}
        onUndo={onUndoUniform}
        onNewChat={startNewChat}
        onClearCurrentDesign={clearCurrentDesign}
        versions={aiVersions}
        onRestoreVersion={onRestoreAIVersion}
        onCompareVersions={onCompareVersions}
        comparisonActive={comparisonActive}
        onGenerateVariation={() => { setRenderTier("preview"); return generateUniform("", "preview"); }}
        onGenerateProof={() => {
          setRenderTier("proof");
          return mode === "uniform"
            ? generateUniform("", "proof")
            : generateArtwork("proof", promptHistory[0]?.prompt || activePrompt);
        }}
        onSaveDesign={onSaveDesign}
        canSaveDesign={Boolean(securityContext?.authenticated)}
        onDownloadDesign={downloadSecuredDesign}
        onDownloadPrompts={downloadPromptHistory}
        onOpenBackgroundRemoval={onOpenBackgroundRemoval}
        toolbarTarget={externalToolbarTarget || promptToolbarTarget}
        aiQuota={securityContext}
        securityLoading={securityLoading}
        securityError={securityError}
        onRetrySetup={() => setSetupAttempt((value) => value + 1)}
        accountRequired={!isAuthenticated || securityContext?.authenticated !== true || Boolean(securityContext?.accountRequired)}
        downloadUnlocked={Boolean(securityContext?.downloadUnlocked)}
        onCompleteOrder={onCompleteOrder}
        />
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-foreground-500">Create with AI</p>
          <p className="mt-0.5 text-[11px] text-foreground-500">Prompt, preview and refine in one workspace.</p>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[9px] font-bold uppercase tracking-wide ${
          connection === "connected"
            ? "border-primary-200 bg-primary-50 text-primary-800"
            : "border-amber-200 bg-amber-50 text-amber-800"
        }`}>
          <span className={`h-1.5 w-1.5 rounded-full ${connection === "connected" ? "bg-primary-500" : "bg-amber-500"}`} />
          {connection === "checking" ? "Checking" : connection === "connected" ? "Ready" : "Setup needed"}
        </span>
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-2 rounded-xl bg-background-100 p-1">
          <button
            type="button"
            onClick={() => { setMode("uniform"); onModeChange?.("uniform"); setError(""); }}
            className={`cursor-pointer rounded-lg px-3 py-2.5 text-[11px] font-bold transition ${mode === "uniform" ? "bg-white text-foreground-950 shadow-sm ring-1 ring-black/5" : "text-foreground-500 hover:text-foreground-800"}`}
          >
            <i className="ri-shirt-line mr-1.5" /> Full uniform
          </button>
          <button
            type="button"
            onClick={() => { setMode("artwork"); onModeChange?.("artwork"); setError(""); }}
            className={`cursor-pointer rounded-lg px-3 py-2.5 text-[11px] font-bold transition ${mode === "artwork" ? "bg-white text-foreground-950 shadow-sm ring-1 ring-black/5" : "text-foreground-500 hover:text-foreground-800"}`}
          >
            <i className="ri-image-edit-line mr-1.5" /> Transparent artwork
          </button>
        </div>

        <div>
          <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.14em] text-foreground-500">Team or brand name</label>
          <input
            value={brandName}
            onChange={(event) => setBrandName(event.target.value)}
            placeholder="e.g. Riverside FC"
            maxLength={80}
            className="w-full rounded-xl border border-background-300 bg-white px-3.5 py-3 text-sm text-foreground-950 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          />
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label className="block text-[10px] font-bold uppercase tracking-[0.14em] text-foreground-500">
              {mode === "uniform" && uniformPlan ? "Refine current design" : "Design brief"}
            </label>
            {mode === "uniform" && uniformPlan && (
              <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-accent-700">
                <i className="ri-image-line" /> Uses canvas image
              </span>
            )}
          </div>
          {mode === "uniform" && uniformPlan && (
            <p className="mb-2 text-[10px] leading-relaxed text-foreground-500">
              Describe only what should change. Everything else is preserved from the current design.
            </p>
          )}
          <textarea
            value={activePrompt}
            onChange={(event) => {
              if (mode === "uniform" && uniformPlan) setRefinementBrief(event.target.value);
              else setBrief(event.target.value);
            }}
            placeholder={mode === "uniform" && uniformPlan
              ? "e.g. Keep everything else, make the shorts black and add three red horizontal chest stripes."
              : mode === "uniform"
                ? "Describe the complete kit: colors, collar, sleeves, pattern and overall feeling…"
                : "Describe the crest, graphic, pattern or visual you want…"}
            maxLength={mode === "uniform" && uniformPlan ? 600 : mode === "uniform" ? 900 : 600}
            rows={4}
            className={`w-full resize-none rounded-t-xl border bg-white px-3.5 py-3 text-sm text-foreground-950 outline-none transition focus:ring-2 ${
              mode === "uniform" && uniformPlan
                ? "border-accent-200 focus:border-accent-500 focus:ring-accent-100"
                : "border-background-300 focus:border-primary-500 focus:ring-primary-100"
            }`}
          />
          <button
            type="button"
            disabled={generating || connection !== "connected" || !activePrompt.trim() || (!brandName.trim() && !(mode === "uniform" && uniformPlan)) || (mode === "uniform" && allDesignControlsLocked)}
            onClick={() => mode === "uniform" && uniformPlan ? generateUniform(refinementBrief, renderTier) : generateDesign(renderTier)}
            className={`inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-b-xl px-3 py-3 text-[11px] font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-45 ${
              mode === "uniform" && uniformPlan ? "bg-accent-500 hover:bg-accent-600" : "bg-primary-700 hover:bg-primary-800"
            }`}
          >
            <i className={generating ? "ri-loader-4-line animate-spin" : "ri-sparkling-2-fill"} />
            {generating
              ? mode === "uniform" && uniformPlan ? "Refining current image…" : mode === "uniform" ? "Designing complete kit…" : "Creating artwork…"
              : mode === "uniform" && uniformPlan ? "Refine current image" : mode === "uniform" ? "Generate full uniform" : "Generate artwork"}
          </button>
        </div>

        <div className="overflow-hidden rounded-xl border border-background-200 bg-white">
          <button
            type="button"
            onClick={() => setHistoryOpen((current) => !current)}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-3 text-left"
          >
            <span className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-background-100 text-foreground-600"><i className="ri-history-line" /></span>
              <span>
                <strong className="block text-[11px] text-foreground-800">Prompt history</strong>
                <span className="block text-[9px] text-foreground-400">Saved for this design session · {promptHistory.length} {promptHistory.length === 1 ? "prompt" : "prompts"}</span>
              </span>
            </span>
            <i className={`ri-arrow-down-s-line text-foreground-400 transition-transform ${historyOpen ? "rotate-180" : ""}`} />
          </button>
          {historyOpen && (
            <div className="border-t border-background-200">
              {promptHistory.length ? (
                <>
                  <div className="max-h-56 space-y-2 overflow-y-auto p-2.5">
                    {promptHistory.map((entry) => (
                      <div key={entry.id} className="rounded-lg bg-background-50 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex rounded-full bg-white px-2 py-0.5 text-[8px] font-bold uppercase tracking-wide text-foreground-500 ring-1 ring-background-200">{entry.kind}</span>
                          <span className="text-[8px] text-foreground-400">{new Date(entry.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
                        </div>
                        <p className="mt-1.5 text-[10px] leading-relaxed text-foreground-700">{entry.prompt}</p>
                        <button type="button" onClick={() => reusePrompt(entry)} className="mt-2 cursor-pointer text-[9px] font-bold text-primary-700 hover:text-primary-900">
                          <i className="ri-corner-up-left-line mr-1" /> Use this prompt
                        </button>
                      </div>
                    ))}
                  </div>
                  <button type="button" onClick={clearPromptHistory} className="w-full cursor-pointer border-t border-background-200 px-3 py-2 text-[9px] font-semibold text-foreground-400 hover:bg-background-50 hover:text-red-600">
                    Clear session history
                  </button>
                </>
              ) : (
                <div className="px-3 py-4 text-center">
                  <i className="ri-chat-history-line text-lg text-foreground-300" />
                  <p className="mt-1 text-[10px] text-foreground-400">Successful prompts will appear here for review and reuse.</p>
                </div>
              )}
            </div>
          )}
        </div>

        {preservationControls}

        <details className="group overflow-hidden rounded-xl border border-background-200 bg-white">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-3">
            <span className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-background-100 text-foreground-600"><i className="ri-equalizer-2-line" /></span>
              <span>
                <strong className="block text-[11px] text-foreground-800">Creative settings</strong>
                <span className="block text-[9px] text-foreground-400">{style}{reference ? " · Reference added" : ""}</span>
              </span>
            </span>
            <i className="ri-arrow-down-s-line text-foreground-400 transition-transform group-open:rotate-180" />
          </summary>
          <div className="space-y-3 border-t border-background-200 p-3">
            <div>
              <label className="mb-1.5 block text-[9px] font-bold uppercase tracking-[0.14em] text-foreground-500">Style</label>
              <select value={style} onChange={(event) => setStyle(event.target.value)} className="w-full rounded-lg border border-background-300 bg-white px-3 py-2.5 text-[11px] text-foreground-950 outline-none focus:border-primary-500">
                {AI_STYLES.map((option) => <option key={option}>{option}</option>)}
              </select>
            </div>

            {mode === "uniform" && (
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="block text-[9px] font-bold uppercase tracking-[0.14em] text-foreground-500">Reference image <span className="font-medium normal-case tracking-normal text-foreground-400">(optional)</span></label>
                  {reference && <button type="button" onClick={() => { setReference(null); onReferenceChange?.(null); onUniformPlanChange?.(null); }} className="cursor-pointer text-[9px] font-bold text-foreground-500 hover:text-red-600">Remove</button>}
                </div>
                {reference ? (
                  <div className="relative overflow-hidden rounded-lg border border-primary-200 bg-background-100">
                    <img src={reference.src} alt="Uniform design reference" className="h-28 w-full object-contain" />
                    <div className="border-t border-primary-100 bg-white px-3 py-2 text-[9px] text-foreground-600">
                      <i className="ri-image-line mr-1 text-primary-700" /> {reference.name}
                    </div>
                  </div>
                ) : (
                  <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-background-300 bg-background-50 px-3 py-3 transition hover:border-primary-400 hover:bg-primary-50/40">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-foreground-500"><i className="ri-image-add-line" /></span>
                    <span className="min-w-0">
                      <strong className="block text-[10px] text-foreground-800">Add inspiration image</strong>
                      <span className="block text-[8px] leading-relaxed text-foreground-500">Guide the next AI result.</span>
                    </span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={chooseReference} />
                  </label>
                )}
              </div>
            )}
          </div>
        </details>

        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</p>}

        {mode === "uniform" && uniformPlan && (
          <div className="space-y-3 rounded-2xl border border-primary-200 bg-white p-3.5 shadow-sm">
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[9px] font-bold uppercase tracking-[0.15em] text-primary-700">Current AI design</p>
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-2 py-1 text-[8px] font-bold uppercase tracking-wide text-primary-800"><i className="ri-layout-2-line" /> Shown on canvas</span>
              </div>
              <h4 className="mt-1 font-heading text-lg font-semibold text-foreground-950">{uniformPlan.name}</h4>
              <p className="mt-1 text-[11px] leading-relaxed text-foreground-500">{uniformPlan.summary}</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={applyUniform} className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary-700 px-3 py-2.5 text-[10px] font-bold text-white hover:bg-primary-800">
                  <i className={applied ? "ri-check-double-line" : "ri-check-line"} /> {applied ? "Applied" : "Apply design"}
                </button>
                <button type="button" disabled={generating} onClick={() => generateUniform("", renderTier)} className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-background-300 bg-white px-3 py-2.5 text-[10px] font-bold text-foreground-700 hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50">
                  <i className={generating ? "ri-loader-4-line animate-spin" : "ri-refresh-line"} /> {generating ? "Designing…" : "New direction"}
                </button>
              </div>
            </div>
            <details className="group rounded-xl border border-background-200 bg-background-50">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-[10px] font-bold text-foreground-700">
                Production mapping details
                <i className="ri-arrow-down-s-line transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-3 border-t border-background-200 p-3">
                <div className="grid grid-cols-2 gap-2 text-[10px]">
                  <div className="rounded-lg bg-background-100 px-3 py-2"><span className="text-foreground-400">Collar</span><strong className="mt-0.5 block text-foreground-800">{uniformPlan.collar}</strong></div>
                  <div className="rounded-lg bg-background-100 px-3 py-2"><span className="text-foreground-400">Sleeves</span><strong className="mt-0.5 block text-foreground-800">{uniformPlan.sleeve}</strong></div>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {Object.entries(uniformPlan.colors).map(([key, value]) => (
                    <div key={key} title={`${AI_COLOR_LABELS[key]}: ${value}`} className="text-center">
                      <span className="mx-auto block h-8 w-8 rounded-full border border-black/10 shadow-sm" style={{ background: value }} />
                      <span className="mt-1 block truncate text-[8px] text-foreground-500">{AI_COLOR_LABELS[key]}</span>
                    </div>
                  ))}
                </div>
                <div className="rounded-lg border border-background-200 px-3 py-2 text-[10px] text-foreground-600">
                  <strong className="text-foreground-800">Pattern:</strong> {uniformPlan.pattern.enabled ? `${uniformPlan.pattern.key} · ${uniformPlan.pattern.view}` : "Clean / none"}
                </div>
              </div>
            </details>
            {uniformPlan.crestSuggestion && (
              <button
                type="button"
                onClick={() => { setMode("artwork"); onModeChange?.("artwork"); setBrief(uniformPlan.crestSuggestion); setPreview(null); }}
                className="w-full cursor-pointer rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-left text-[10px] text-primary-800 hover:bg-primary-100"
              >
                <strong className="block">Optional matching crest</strong>
                <span>{uniformPlan.crestSuggestion}</span>
                <span className="mt-1 block font-bold">Open in Transparent artwork →</span>
              </button>
            )}
          </div>
        )}

        {mode === "artwork" && preview && (
          <div className="rounded-2xl border border-primary-200 bg-[linear-gradient(45deg,#f1efe8_25%,transparent_25%),linear-gradient(-45deg,#f1efe8_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#f1efe8_75%),linear-gradient(-45deg,transparent_75%,#f1efe8_75%)] bg-[length:18px_18px] bg-[position:0_0,0_9px,9px_-9px,-9px_0px] p-3">
            <img src={preview.src} alt="Generated transparent uniform artwork" className="mx-auto aspect-square max-h-64 w-full object-contain" />
          </div>
        )}

        {mode === "artwork" && preview && (
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <button type="button" onClick={() => onPlace(preview)} className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-700 px-4 py-3 text-sm font-bold text-white transition hover:bg-primary-800">
              <i className="ri-add-circle-line" /> Place on uniform
            </button>
            <button type="button" aria-label="Clear AI preview" onClick={() => setPreview(null)} className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-background-300 bg-white px-3 text-foreground-600 hover:bg-background-100">
              <i className="ri-delete-bin-line" />
            </button>
          </div>
        )}

        {canUndoUniform && mode === "uniform" && (
          <button type="button" onClick={onUndoUniform} className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-background-300 bg-white px-4 py-2.5 text-xs font-bold text-foreground-700 hover:bg-background-100">
            <i className="ri-arrow-go-back-line" /> Undo last AI design
          </button>
        )}
        <p className="text-[10px] leading-relaxed text-foreground-500">AI creates an editable design direction—not a manufacturing cut file. Confirm colors, spelling and production suitability before ordering.</p>
      </div>
    </div>
  );
}

/**
 * Placeable graphics library. Each swatch previews with the customer's own
 * two colours, so what they click is what lands on the garment — a library of
 * fixed-colour thumbnails would mean every choice arrives in the wrong
 * palette and needs recolouring.
 */
export function SkinsPanel({ colorA, colorB, onAdd, onUpload }) {
  return (
    <div>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400 mb-3">
        Patterns
      </h3>
      <p className="text-xs text-foreground-600 font-label mb-4">
        Click one to drop it on the kit, then drag it anywhere and resize it.
      </p>

      {/* Own artwork sits above the library: a club arriving with its own
          pattern shouldn't have to scroll past a dozen generic ones first. */}
      <label className="flex flex-col items-center justify-center gap-1.5 w-full py-5 rounded-lg border-2 border-dashed border-background-300 hover:border-primary-400 hover:bg-primary-50/20 cursor-pointer transition-colors text-center mb-2">
        <i className="ri-upload-cloud-2-line text-xl text-foreground-400" />
        <span className="text-xs font-semibold text-foreground-700">Upload pattern</span>
        <span className="text-[10px] text-foreground-500 font-label px-3">
          PNG, JPG or SVG — tileable artwork works best
        </span>
        <input type="file" accept="image/*" className="hidden" onChange={onUpload} />
      </label>
      <p className="text-[10px] text-foreground-500 font-label mb-5">
        Uploaded patterns keep their own colours — they aren't re-tinted to your kit palette.
      </p>

      {skinGroups.map((group) => (
        <div key={group} className="mb-4">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-foreground-400 block mb-2">
            {group}
          </span>
          <div className="grid grid-cols-4 gap-2">
            {skinLibrary
              .filter((s) => s.group === group)
              .map((s) => (
                <button
                  key={s.key}
                  type="button"
                  title={s.label}
                  aria-label={s.label}
                  onClick={() => onAdd(s.key)}
                  className="aspect-square rounded-lg overflow-hidden border border-background-200/70 hover:border-primary-400 hover:ring-2 hover:ring-primary-200 transition-all cursor-pointer"
                >
                  <img
                    src={skinDataUri(s.key, colorA, colorB)}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
          </div>
        </div>
      ))}

      <p className="text-[11px] text-foreground-500 font-label pt-2 border-t border-background-200/70">
        Skins follow your two garment colours. Change the shirt or trim colour in
        <span className="font-semibold"> Design</span> and every skin updates with it.
      </p>
    </div>
  );
}

const presetColourways = [
  { key: "club-red", label: "Club Red", colors: ["#c0392b", "#ffffff", "#1b1a16"] },
  { key: "navy-gold", label: "Navy & Gold", colors: ["#0c2340", "#e4a11b", "#ffffff"] },
  { key: "forest", label: "Forest", colors: ["#0c8a57", "#f6f1e7", "#086b44"] },
  { key: "blackout", label: "Blackout", colors: ["#1b1a16", "#3d3d3d", "#9b9b9b"] },
  { key: "sky", label: "Sky", colors: ["#1f5c7a", "#ffffff", "#e4583a"] },
  { key: "sand", label: "Sand", colors: ["#d9c7b8", "#7a6a53", "#ffffff"] },
  { key: "white-navy", label: "White & Navy", colors: ["#ffffff", "#0c2340", "#0c2340"] },
  { key: "white-royal", label: "White & Royal", colors: ["#ffffff", "#1d4ed8", "#1d4ed8"] },
  { key: "white-red", label: "White & Red", colors: ["#ffffff", "#c0392b", "#1b1a16"] },
  { key: "white-forest", label: "White & Forest", colors: ["#ffffff", "#0c8a57", "#086b44"] },
  { key: "white-gold", label: "White & Gold", colors: ["#ffffff", "#e4a11b", "#0c2340"] },
  { key: "white-maroon", label: "White & Maroon", colors: ["#ffffff", "#7f1d1d", "#7f1d1d"] },
  { key: "white-purple", label: "White & Purple", colors: ["#ffffff", "#5b21b6", "#5b21b6"] },
  { key: "white-teal", label: "White & Teal", colors: ["#ffffff", "#0f766e", "#0f766e"] },
  { key: "royal-white", label: "Royal", colors: ["#1d4ed8", "#ffffff", "#0f172a"] },
  { key: "maroon-gold", label: "Maroon", colors: ["#7f1d1d", "#d4af37", "#f8fafc"] },
  { key: "purple-gold", label: "Purple", colors: ["#5b21b6", "#f4c430", "#ffffff"] },
  { key: "teal-coral", label: "Teal & Coral", colors: ["#0f766e", "#fb7185", "#f8fafc"] },
  { key: "orange-navy", label: "Orange", colors: ["#f05a28", "#0c2340", "#ffffff"] },
  { key: "graphite-lime", label: "Graphite", colors: ["#2b2d31", "#9acd32", "#f5f5f5"] },
  { key: "dominica", label: "Dominica", colors: ["#006b3f", "#fcd116", "#000000"] },
  { key: "aqua-black", label: "Aqua", colors: ["#06b6d4", "#111827", "#ffffff"] },
  { key: "pink-charcoal", label: "Pink", colors: ["#ec4899", "#374151", "#ffffff"] },
  { key: "lime-navy", label: "Lime", colors: ["#84cc16", "#172554", "#ffffff"] },
  { key: "chocolate-cream", label: "Chocolate", colors: ["#713f12", "#fef3c7", "#92400e"] },
  { key: "silver-blue", label: "Silver & Blue", colors: ["#94a3b8", "#1e3a8a", "#ffffff"] },
  { key: "yellow-black", label: "Yellow", colors: ["#facc15", "#111827", "#ffffff"] },
  { key: "scarlet-navy", label: "Scarlet", colors: ["#dc2626", "#0f172a", "#f8fafc"] },
];

const presetLayouts = [
  { key: "chest-crest", label: "Chest crest", icon: "ri-shield-star-line" },
  { key: "name-number", label: "Name + number", icon: "ri-t-shirt-line" },
  { key: "sponsor-bar", label: "Sponsor bar", icon: "ri-layout-row-line" },
  { key: "sleeve-badge", label: "Sleeve badge", icon: "ri-award-line" },
];

export function LayersPanel({
  layers,
  view,
  selectedId,
  onSelect,
  onRemove,
  onReorder,
  onApplyColourway,
}) {
  const viewLayers = layers.filter((l) => l.view === view);
  const viewLabel = {
    front: "Front",
    side: "Side",
    "sleeve-left": "Left sleeve",
    "sleeve-right": "Right sleeve",
    back: "Back",
  }[view] || "Design";

  return (
    <div>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400 mb-3">
        Quick colourways
      </h3>
      <div className="grid grid-cols-3 gap-2 mb-5" aria-label="Quick uniform colourways">
        {presetColourways.map((p) => (
          <button
            key={p.key}
            type="button"
            title={p.label}
            aria-label={`Apply ${p.label} colourway`}
            onClick={() => onApplyColourway?.(p.colors)}
            className="rounded-lg border border-background-200/70 hover:border-primary-400 hover:ring-2 hover:ring-primary-100 transition-all cursor-pointer overflow-hidden"
          >
            <span className="flex h-8">
              {p.colors.map((c, index) => (
                <span key={`${p.key}-${index}`} className="flex-1" style={{ backgroundColor: c }} />
              ))}
            </span>
            <span className="block text-[10px] font-label text-foreground-600 py-1 px-1 truncate">
              {p.label}
            </span>
          </button>
        ))}
      </div>

      <h3 className="text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400 mb-3">
        Starter layouts
      </h3>
      <div className="grid grid-cols-2 gap-2 mb-5">
        {presetLayouts.map((p) => (
          <button
            key={p.key}
            type="button"
            disabled
            title="Coming soon"
            className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-background-200/70 bg-background-100/40 text-left opacity-60 cursor-not-allowed"
          >
            <i className={`${p.icon} text-foreground-400`} />
            <span className="text-[11px] font-label text-foreground-600 truncate">{p.label}</span>
          </button>
        ))}
      </div>

      <h3 className="text-[11px] font-semibold uppercase tracking-[0.15em] text-foreground-400 mb-4 pt-2 border-t border-background-200/70">
        On this design — {viewLabel}
      </h3>
      {viewLayers.length === 0 ? (
        <p className="text-xs text-foreground-500 font-label">
          Nothing here yet. Add text or a logo, and it'll show up in this list.
        </p>
      ) : (
        <div className="space-y-2">
          {[...viewLayers].reverse().map((layer, i) => (
            <div
              key={layer.id}
              onClick={() => onSelect(layer.id)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-colors ${
                selectedId === layer.id
                  ? "border-primary-400 bg-primary-50/50"
                  : "border-background-200/70 hover:bg-background-100"
              }`}
            >
              <i
                className={`text-sm flex-shrink-0 text-foreground-500 ${
                  layer.type === "text"
                    ? "ri-font-size"
                    : layer.type === "skin"
                    ? "ri-shapes-line"
                    : "ri-image-line"
                }`}
              />
              <span className="text-xs font-medium text-foreground-800 truncate flex-1">
                {layer.type === "text"
                  ? layer.text || "Text"
                  : layer.type === "skin"
                  ? findSkin(layer.skinKey)?.label || "Skin"
                  : "Logo"}
              </span>
              <button
                type="button"
                aria-label="Move up"
                disabled={i === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  onReorder(layer.id, "up");
                }}
                className="w-6 h-6 flex items-center justify-center text-foreground-400 hover:text-foreground-800 disabled:opacity-30 cursor-pointer"
              >
                <i className="ri-arrow-up-s-line" />
              </button>
              <button
                type="button"
                aria-label="Move down"
                disabled={i === viewLayers.length - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  onReorder(layer.id, "down");
                }}
                className="w-6 h-6 flex items-center justify-center text-foreground-400 hover:text-foreground-800 disabled:opacity-30 cursor-pointer"
              >
                <i className="ri-arrow-down-s-line" />
              </button>
              <button
                type="button"
                aria-label="Delete layer"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(layer.id);
                }}
                className="w-6 h-6 flex items-center justify-center text-foreground-400 hover:text-accent-500 cursor-pointer"
              >
                <i className="ri-delete-bin-line" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
