// Preserve legacy named anchors alongside the drag editor’s percentage coordinates.
export const POSITION_CHOICES = [
  { value: "top-left", label: "↖", title: "Top left", css: "left top" },
  { value: "top", label: "↑", title: "Top", css: "center top" },
  { value: "top-right", label: "↗", title: "Top right", css: "right top" },
  { value: "left", label: "←", title: "Left", css: "left center" },
  { value: "center", label: "•", title: "Center", css: "center" },
  { value: "right", label: "→", title: "Right", css: "right center" },
  { value: "bottom-left", label: "↙", title: "Bottom left", css: "left bottom" },
  { value: "bottom", label: "↓", title: "Bottom", css: "center bottom" },
  { value: "bottom-right", label: "↘", title: "Bottom right", css: "right bottom" },
];

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 2.5;
export const DIRECTORY_COVER_RATIO = 4 / 3;
export const DIRECTORY_COVER_FRAME = "aspect-[4/3]";

/** Keep the stored fit value on untouched photos from older CMS versions. */
export function normalizeImageFit(value, fallback = "cover") {
  return value === "smart" || value === "contain" || value === "cover" ? value : fallback;
}

/** Matches a free-form "37% 62%" position produced by dragging. */
const PERCENT_POSITION = /^(-?\d{1,3}(?:\.\d+)?)%\s+(-?\d{1,3}(?:\.\d+)?)%$/;

/** "37% 62%" -> { x: 37, y: 62 }, or null for a keyword/legacy value. */
export function parsePosition(value) {
  const m = PERCENT_POSITION.exec(String(value || "").trim());
  if (!m) return null;
  return { x: clampPercent(m[1]), y: clampPercent(m[2]) };
}

export const formatPosition = (x, y) =>
  `${Math.round(clampPercent(x))}% ${Math.round(clampPercent(y))}%`;

const clampPercent = (n) => Math.min(100, Math.max(0, Number(n) || 0));

/**
 * Position as it goes into CSS `object-position`.
 *
 * Accepts BOTH the free-form percentages the drag editor now writes and the
 * nine keyword anchors it replaced. Listings saved before the change keep
 * rendering exactly as they did — "center", "top-left" and friends are still
 * resolved — so no migration is needed and nothing already published shifts.
 */
export function cssObjectPosition(value) {
  const pct = parsePosition(value);
  if (pct) return `${pct.x}% ${pct.y}%`;
  return POSITION_CHOICES.find((p) => p.value === value)?.css || "center";
}

/**
 * Any stored value -> {x, y} percentages, so the drag editor can start from
 * whatever is already saved rather than snapping a legacy listing to centre
 * the moment someone opens it.
 */
export function positionToPercent(value) {
  const pct = parsePosition(value);
  if (pct) return pct;
  const css = POSITION_CHOICES.find((p) => p.value === value)?.css || "center";
  const x = css.includes("left") ? 0 : css.includes("right") ? 100 : 50;
  const y = css.includes("top") ? 0 : css.includes("bottom") ? 100 : 50;
  return { x, y };
}

export function clampZoom(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, n));
}

/**
 * Pixel travel available on each axis after object-fit: cover and zoom are
 * applied. Dragging should be normalized against the real overflow, not the
 * frame size: a square logo in a wide cover has substantial vertical travel
 * but very little horizontal travel, while a banner has the inverse.
 */
export function coverDragTravel(frameWidth, frameHeight, naturalRatio, zoom = 1) {
  const width = Math.max(0, Number(frameWidth) || 0);
  const height = Math.max(0, Number(frameHeight) || 0);
  const ratio = Number(naturalRatio);
  const z = clampZoom(zoom);
  if (!width || !height) return { x: 1, y: 1 };

  if (!Number.isFinite(ratio) || ratio <= 0) {
    const fallback = Math.max(0.1, z - 1);
    return {
      x: Math.max(1, width * fallback),
      y: Math.max(1, height * fallback),
    };
  }

  const frameRatio = width / height;
  const renderedWidth = ratio >= frameRatio ? height * ratio : width;
  const renderedHeight = ratio >= frameRatio ? height : width / ratio;
  return {
    x: Math.max(1, renderedWidth * z - width),
    y: Math.max(1, renderedHeight * z - height),
  };
}

/** The frame clips the image. Zoom around the same anchor used by object-fit. */
export function imageCropStyle(position, zoom) {
  const z = clampZoom(zoom ?? 1);
  return {
    objectPosition: cssObjectPosition(position),
    ...(z !== 1
      ? {
          transform: `scale(${z})`,
          // A scaled image has no object-position travel when its intrinsic
          // ratio matches the frame (especially common for square profile
          // photos). Moving the transform origin makes the saved x/y focal
          // point visibly pan the zoomed image in every aspect ratio.
          transformOrigin: cssObjectPosition(position),
        }
      : {}),
  };
}
