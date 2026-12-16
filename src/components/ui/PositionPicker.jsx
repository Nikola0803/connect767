import { useEffect, useEffectEvent, useRef, useState } from "react";
import ListingCover from "./ListingCover";
import {
  DIRECTORY_COVER_RATIO,
  ZOOM_MIN,
  ZOOM_MAX,
  clampZoom,
  positionToPercent,
  formatPosition,
  imageCropStyle,
  coverDragTravel,
} from "../../lib/imagePosition";

const KEY_OFFSETS = {
  ArrowLeft: [5, 0],
  ArrowRight: [-5, 0],
  ArrowUp: [0, 5],
  ArrowDown: [0, -5],
};

/** Edit the crop directly on the published cover frame or round profile photo. */
export default function PositionPicker({
  position,
  zoom,
  onPositionChange,
  onZoomChange,
  label,
  src,
  shape = "cover",
}) {
  const frameRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const [loadedPhoto, setLoadedPhoto] = useState(null);
  const isLogo = shape === "logo";
  const frameRatio = isLogo ? 1 : DIRECTORY_COVER_RATIO;
  const naturalRatio = loadedPhoto && loadedPhoto.src === src ? loadedPhoto.ratio : frameRatio;
  const pct = positionToPercent(position);
  const z = clampZoom(zoom);

  // Exact-fit photos need a little zoom to pan. At 1×, a wider or taller
  // photo already has travel on one axis. Keep the other anchor unchanged
  // so a slight diagonal drag won't move the focal point on later zooms.
  const panZoom = z === ZOOM_MIN && naturalRatio === frameRatio ? 1.1 : z;
  const canPanX = panZoom > ZOOM_MIN || naturalRatio > frameRatio;
  const canPanY = panZoom > ZOOM_MIN || naturalRatio < frameRatio;

  const measurePhoto = ({ currentTarget: { naturalWidth, naturalHeight } }) => {
    if (naturalWidth && naturalHeight) {
      setLoadedPhoto({ src, ratio: naturalWidth / naturalHeight });
    }
  };

  const beginDrag = (event) => {
    if (!src || (event.touches ? event.touches.length !== 1 : event.button !== 0)) return;
    const point = event.touches?.[0] ?? event;
    const { width, height } = frameRef.current.getBoundingClientRect();
    setDrag({
      startX: point.clientX,
      startY: point.clientY,
      origin: pct,
      travel: coverDragTravel(width, height, naturalRatio, panZoom),
    });
  };

  const movePhoto = useEffectEvent((event) => {
    if (!drag) return;
    if (event.touches && event.touches.length !== 1) {
      setDrag(null);
      return;
    }
    if (event.cancelable) event.preventDefault();
    const point = event.touches?.[0] ?? event;
    // Increasing object-position moves the image in the opposite direction.
    const dx = canPanX ? ((drag.startX - point.clientX) / drag.travel.x) * 100 : 0;
    const dy = canPanY ? ((drag.startY - point.clientY) / drag.travel.y) * 100 : 0;
    const next = formatPosition(drag.origin.x + dx, drag.origin.y + dy);
    if (next === formatPosition(pct.x, pct.y)) return;
    if (panZoom !== z) onZoomChange(panZoom);
    onPositionChange(next);
  });

  useEffect(() => {
    if (!drag) return;
    const end = () => setDrag(null);
    window.addEventListener("mousemove", movePhoto);
    window.addEventListener("touchmove", movePhoto, { passive: false });
    window.addEventListener("mouseup", end);
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    window.addEventListener("blur", end);
    return () => {
      window.removeEventListener("mousemove", movePhoto);
      window.removeEventListener("touchmove", movePhoto);
      window.removeEventListener("mouseup", end);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
      window.removeEventListener("blur", end);
    };
  }, [drag]);

  const moveWithKeys = (event) => {
    const offset = KEY_OFFSETS[event.key];
    if (!offset) return;
    event.preventDefault();
    if ((offset[0] && !canPanX) || (offset[1] && !canPanY)) return;
    if (panZoom !== z) onZoomChange(panZoom);
    onPositionChange(formatPosition(pct.x + offset[0], pct.y + offset[1]));
  };

  const changeZoom = (amount) => onZoomChange(clampZoom((z + amount).toFixed(2)));

  const frameProps = src ? {
    role: "group",
    "aria-label": "Photo position. Use arrow keys to reposition.",
    tabIndex: 0,
    onKeyDown: moveWithKeys,
    onMouseDown: beginDrag,
    onTouchStart: beginDrag,
  } : {};
  const frameClass = `select-none focus-visible:outline-2 focus-visible:outline-primary-600 ${
    src ? `touch-none ${drag ? "cursor-grabbing" : "cursor-grab"}` : ""
  }`;
  const grid = drag && (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      <div className="absolute left-1/3 inset-y-0 w-px bg-background-50/50" />
      <div className="absolute left-2/3 inset-y-0 w-px bg-background-50/50" />
      <div className="absolute top-1/3 inset-x-0 h-px bg-background-50/50" />
      <div className="absolute top-2/3 inset-x-0 h-px bg-background-50/50" />
    </div>
  );

  return (
    <div className={isLogo ? "mt-3 rounded-2xl border border-background-200/80 bg-background-50/70 p-4 sm:p-5" : "min-w-0"}>
      {label && (
        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.12em] text-foreground-600">
          {label}
        </p>
      )}
      {isLogo ? (
        <div
          {...frameProps}
          ref={frameRef}
          className={`relative mx-auto size-32 overflow-hidden rounded-full border-2 border-background-300 bg-background-100 shadow-sm ${frameClass}`}
        >
          {src && (
            <img
              src={src}
              alt="Position preview"
              draggable={false}
              onLoad={measurePhoto}
              className="pointer-events-none size-full object-cover"
              style={imageCropStyle(position, z)}
            />
          )}
          {grid}
        </div>
      ) : (
        <ListingCover
          {...frameProps}
          frameRef={frameRef}
          listing={{ coverPhoto: src, coverPosition: position, coverZoom: z }}
          alt="Cover photo"
          loading="eager"
          onLoad={measurePhoto}
          className={`rounded-xl ${frameClass}`}
        >
          {grid}
        </ListingCover>
      )}

      {src ? (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-2">
            <button
              type="button"
              aria-label="Reposition photo"
              title="Drag or use the arrow keys to reposition"
              onMouseDown={beginDrag}
              onTouchStart={beginDrag}
              onClick={() => frameRef.current.focus({ preventScroll: true })}
              className="inline-flex min-h-11 touch-none cursor-move items-center gap-1.5 text-xs font-label text-foreground-600"
            >
              <i className="ri-drag-move-2-line text-base" aria-hidden="true" />
              Drag photo to reposition
            </button>
            <button
              type="button"
              onClick={() => {
                onPositionChange(formatPosition(50, 50));
                onZoomChange(ZOOM_MIN);
              }}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-xs font-semibold text-primary-700 hover:text-primary-800"
            >
              <i className="ri-restart-line text-sm" aria-hidden="true" />
              Reset position
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={z <= ZOOM_MIN}
              onClick={() => changeZoom(-0.1)}
              className="flex size-11 flex-none items-center justify-center rounded-lg border border-background-200 bg-background-50 text-foreground-600 transition-colors hover:border-primary-300 hover:text-primary-800 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <i className="ri-subtract-line" aria-hidden="true" />
            </button>
            <input
              type="range"
              aria-label="Photo zoom"
              aria-valuetext={`${Math.round(z * 100)}%`}
              min={ZOOM_MIN}
              max={ZOOM_MAX}
              step={0.05}
              value={z}
              onChange={(event) => onZoomChange(Number(event.target.value))}
              className="h-11 min-w-0 flex-1 cursor-pointer accent-primary-500"
            />
            <button
              type="button"
              aria-label="Zoom in"
              disabled={z >= ZOOM_MAX}
              onClick={() => changeZoom(0.1)}
              className="flex size-11 flex-none items-center justify-center rounded-lg border border-background-200 bg-background-50 text-foreground-600 transition-colors hover:border-primary-300 hover:text-primary-800 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <i className="ri-add-line" aria-hidden="true" />
            </button>
            <span className="w-10 text-right text-xs font-semibold tabular-nums text-foreground-600">
              {Math.round(z * 100)}%
            </span>
          </div>
        </>
      ) : (
        <p className="mt-3 text-sm text-foreground-500">Upload an image to position it.</p>
      )}
    </div>
  );
}
