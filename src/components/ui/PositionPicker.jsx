import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Button from "./Button";
import ListingCardCover, { ListingCoverBackdrop } from "./ListingCardCover";
import useCoverGestures from "../../hooks/useCoverGestures";
import {
  DIRECTORY_COVER_FRAME,
  DIRECTORY_COVER_RATIO,
  ZOOM_MIN,
  ZOOM_MAX,
  clampZoom,
  positionToPercent,
  formatPosition,
  imageCropStyle,
  resolveSmartImageFit,
  coverDragTravel,
} from "../../lib/imagePosition";

const centered = { position: "50% 50%", zoom: 1 };
const modes = [
  ["smart", "Smart", "ri-magic-line"],
  ["contain", "Full image", "ri-aspect-ratio-line"],
  ["cover", "Reposition", "ri-drag-move-2-line"],
];

function ZoomButton({ zoom, onZoomChange, increase, label }) {
  return (
    <button
      type="button"
      aria-label={label || (increase ? "Zoom in" : "Zoom out")}
      disabled={increase ? zoom >= ZOOM_MAX : zoom <= ZOOM_MIN}
      onClick={() => onZoomChange(clampZoom(Number((zoom + (increase ? 0.1 : -0.1)).toFixed(2))))}
      className={`grid shrink-0 place-items-center rounded-lg text-foreground-700 hover:bg-primary-50 hover:text-primary-800 disabled:opacity-35 ${label ? "size-9 border border-background-200" : "size-11 sm:size-9"}`}
    >
      <i className={increase ? "ri-add-line" : "ri-subtract-line"} aria-hidden="true" />
    </button>
  );
}

function ZoomControls({ zoom, onZoomChange, logo }) {
  return (
    <div className="flex items-center gap-2">
      <ZoomButton zoom={zoom} onZoomChange={onZoomChange} label={logo && "Decrease zoom"} />
      <input
        type="range"
        aria-label="Photo zoom"
        min={ZOOM_MIN}
        max={ZOOM_MAX}
        step={logo ? 0.05 : 0.01}
        value={zoom}
        onChange={(e) => onZoomChange(Number(e.target.value))}
        className={`min-w-0 flex-1 cursor-pointer ${logo ? "accent-primary-500" : "h-10 accent-primary-500"}`}
      />
      <ZoomButton zoom={zoom} onZoomChange={onZoomChange} label={logo && "Increase zoom"} increase />
      {!logo && <span className="w-12 text-right text-sm font-semibold tabular-nums">{Math.round(zoom * 100)}%</span>}
    </div>
  );
}

function Guides() {
  return <div aria-hidden="true" className="crop-guides pointer-events-none absolute inset-1/3 border border-white/70" />;
}

function CoverDialog({ src, title, naturalRatio, position, zoom, onApply, onCancel }) {
  // Keep trial changes out of the form (including its saved drafts) until Apply.
  const [draft, setDraft] = useState({ position, zoom: clampZoom(zoom) });
  const dialog = useRef(null);
  const frame = useCoverGestures({ src, naturalRatio, ...draft, onChange: setDraft });
  useLayoutEffect(() => {
    const el = dialog.current;
    if (el.showModal) el.showModal();
    else el.open = true;
    return () => el.close?.();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label="Reposition cover photo"
      onCancel={onCancel}
      className="cover-dialog m-auto rounded-3xl border border-background-200 bg-background-50 text-foreground-950 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-heading text-xl font-semibold sm:text-2xl">Reposition cover photo</h2>
          <p id="cover-help" className="mt-1 text-sm text-foreground-600">
            Drag to move. Pinch or scroll to zoom.
            <span className="sr-only">Use arrow keys to move and plus or minus to zoom.</span>
          </p>
        </div>
        <button type="button" aria-label="Close" onClick={onCancel} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-background-100">
          <i className="ri-close-line text-xl" aria-hidden="true" />
        </button>
      </div>
      <div className="my-4 grid items-start gap-3 md:my-6 md:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] md:gap-7">
        <div className="min-w-0">
          <div
            {...frame}
            role="group"
            aria-label="Cover photo position"
            aria-describedby="cover-help"
            tabIndex={0}
            className={`cover-crop relative ${DIRECTORY_COVER_FRAME} touch-none cursor-grab select-none overflow-hidden rounded-2xl bg-background-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 active:cursor-grabbing`}
          >
            <img src={src} alt="" draggable={false} className="listing-cover-media pointer-events-none absolute inset-0 w-full object-cover" style={imageCropStyle(draft.position, draft.zoom)} />
            <Guides />
          </div>
          <div className="mt-2">
            <ZoomControls zoom={draft.zoom} onZoomChange={(zoom) => setDraft({ ...draft, zoom })} />
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-background-200 bg-background-50 p-2 shadow-sm md:block">
          <div className={`relative w-24 shrink-0 overflow-hidden rounded-xl md:w-full ${DIRECTORY_COVER_FRAME}`}>
            <ListingCardCover
              listing={{ title, image: src, coverFit: "cover", coverPosition: draft.position, coverZoom: draft.zoom }}
              alt="Directory cover preview"
            />
          </div>
          <div className="min-w-0 md:px-2 md:py-4">
            <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-primary-700">
              <span className="size-1.5 rounded-full bg-accent-500" />Directory preview
            </p>
            <p className="mt-1 line-clamp-2 font-heading text-base font-semibold [overflow-wrap:anywhere] md:text-xl">{title || "Your listing"}</p>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-background-200 pt-4">
        <button type="button" onClick={() => setDraft(centered)} className="mr-auto inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary-700 hover:underline">
          <i className="ri-restart-line" aria-hidden="true" />Reset
        </button>
        <Button variant="ghost" className="min-h-11" onClick={onCancel}>Cancel</Button>
        <Button className="min-h-11 min-w-20 sm:min-w-28" onClick={() => onApply(draft)}>Apply</Button>
      </div>
    </dialog>
  );
}

function CoverPicker({ src, title, position, zoom, fit = "smart", onCropChange }) {
  const [editing, setEditing] = useState(false);
  const [ratio, setRatio] = useState(null);
  const display = resolveSmartImageFit(fit, ratio, DIRECTORY_COVER_RATIO);
  const contained = display === "contain";
  const backdrop = contained && ratio && Math.abs(ratio / DIRECTORY_COVER_RATIO - 1) > 0.01;

  return (
    <>
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.12em] text-foreground-600">Directory card preview</p>
      <div className={`relative w-full ${DIRECTORY_COVER_FRAME} touch-auto overflow-hidden rounded-2xl bg-background-100 shadow-sm`}>
        {contained && <ListingCoverBackdrop src={src} />}
        <img
          src={src}
          alt="Position preview"
          draggable={false}
          onLoad={({ currentTarget: img }) => setRatio(img.naturalWidth / img.naturalHeight)}
          className={`listing-cover-media pointer-events-none absolute inset-0 w-full ${contained ? "object-contain" : "object-cover"}`}
          style={imageCropStyle(position, zoom, display)}
        />
      </div>
      <div className="mt-4 grid grid-cols-3 gap-1.5" role="group" aria-label="Cover photo display">
        {modes.map(([mode, name, icon]) => (
          <button
            key={mode}
            type="button"
            aria-pressed={fit === mode}
            aria-haspopup={mode === "cover" ? "dialog" : undefined}
            onClick={() => mode === "cover" ? setEditing(true) : onCropChange(mode, centered)}
            className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border border-background-200 py-2 text-xs font-semibold hover:border-primary-400 aria-pressed:border-primary-500 aria-pressed:bg-primary-50 aria-pressed:text-primary-800"
          >
            <i className={`${icon} text-base`} aria-hidden="true" />{name}
          </button>
        ))}
      </div>
      <p className="mt-3 text-sm leading-relaxed text-foreground-500">
        {backdrop ? "The entire photo is visible with a soft background."
          : contained ? "The entire photo is visible."
          : fit === "smart" ? "Smart mode fills this frame and keeps your focal point."
          : "Choose Reposition to adjust your crop."}
      </p>
      {editing && (
        <CoverDialog
          src={src} title={title} naturalRatio={ratio}
          position={fit === "cover" ? position : centered.position}
          zoom={fit === "cover" ? zoom : 1}
          onCancel={() => setEditing(false)}
          onApply={(crop) => {
            onCropChange("cover", crop);
            setEditing(false);
          }}
        />
      )}
    </>
  );
}

function LogoPicker({ src, position, zoom = 1, onZoomChange, onPositionChange }) {
  const frameRef = useRef(null);
  const dragRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [loadedPhoto, setLoadedPhoto] = useState(null);
  const naturalRatio = loadedPhoto?.src === src ? loadedPhoto?.ratio : null;

  const pct = positionToPercent(position);
  const z = zoom || 1;

  const beginDrag = (e) => {
    if (!src) return;
    e.preventDefault();
    // Exact-ratio images have no movable overflow at 1x. Give the image a
    // small amount of travel as soon as repositioning starts so dragging is
    // visibly responsive instead of appearing broken.
    const dragZoom = z <= ZOOM_MIN ? 1.1 : z;
    if (z <= ZOOM_MIN) onZoomChange(dragZoom);
    const point = e.touches?.[0] ?? e;
    dragRef.current = {
      startX: point.clientX,
      startY: point.clientY,
      originX: pct.x,
      originY: pct.y,
      rect: frameRef.current?.getBoundingClientRect(),
      naturalRatio,
      zoom: dragZoom,
    };
    setDragging(true);
  };

  const onMove = useCallback(
    (e) => {
      const d = dragRef.current;
      if (!d?.rect) return;
      if (e.cancelable) e.preventDefault();
      const point = e.touches?.[0] ?? e;

      // object-position moves the image OPPOSITE to the percentage, so the
      // delta is inverted — otherwise dragging left would push the picture
      // right and feel broken.
      //
      // Each axis has different movable overflow depending on the source
      // image ratio. Normalize against that real travel so a portrait/square
      // image can move vertically inside a wide cover just as reliably as a
      // banner can move horizontally.
      const travel = coverDragTravel(
        d.rect.width,
        d.rect.height,
        d.naturalRatio,
        d.zoom,
      );

      const nextX = d.originX - ((point.clientX - d.startX) / travel.x) * 100;
      const nextY = d.originY - ((point.clientY - d.startY) / travel.y) * 100;
      onPositionChange(formatPosition(nextX, nextY));
    },
    [onPositionChange],
  );

  useEffect(() => {
    if (!dragging) return;
    const end = () => {
      dragRef.current = null;
      setDragging(false);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("mouseup", end);
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("mouseup", end);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
  }, [dragging, onMove]);


  const moveWithKeys = (event) => {
    if (event.target !== event.currentTarget) return;
    const offsets = { ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    if (z <= ZOOM_MIN) onZoomChange(1.1);
    onPositionChange(formatPosition(pct.x + offset[0], pct.y + offset[1]));
  };


  return (
    <>
      <p className="mb-4 inline-flex items-center gap-1.5 text-xs font-label text-foreground-400">
        <i className="ri-drag-move-2-line" aria-hidden="true" />Drag photo to reposition
      </p>
      <div
        ref={frameRef}
        role="group"
        aria-label="Photo position. Use arrow keys to reposition."
        tabIndex={0}
        onKeyDown={moveWithKeys}
        onMouseDown={beginDrag}
        onTouchStart={beginDrag}
        className={`relative mx-auto size-32 touch-none select-none overflow-hidden rounded-full border-2 bg-background-100 shadow-sm focus-visible:outline-2 focus-visible:outline-primary-600 ${dragging ? "border-primary-500 cursor-grabbing" : "border-background-300 cursor-grab hover:border-primary-400"}`}
      >
        <img
          src={src} alt="Position preview" draggable={false}
          onLoad={({ currentTarget: img }) => setLoadedPhoto({ src, ratio: img.naturalWidth / img.naturalHeight })}
          className="w-full h-full pointer-events-none object-cover"
          style={imageCropStyle(position, zoom)}
        />
        {dragging && <Guides />}
      </div>
      <div className="mx-auto mt-3 flex w-fit items-center gap-1 rounded-xl border border-background-200 bg-background-50 p-1 shadow-sm">
        <button
          type="button" aria-label="Reposition photo" title="Drag to reposition photo"
          onMouseDown={beginDrag} onTouchStart={beginDrag}
          className="grid size-11 touch-none cursor-move place-items-center rounded-lg bg-primary-600 text-background-50 sm:size-9"
        >
          <i className="ri-drag-move-2-line text-base" aria-hidden="true" />
        </button>
        <ZoomButton zoom={z} onZoomChange={onZoomChange} />
        <ZoomButton zoom={z} onZoomChange={onZoomChange} increase />
      </div>
      <p className="my-4 text-sm leading-relaxed font-label text-foreground-500">Drag directly on the preview, then fine-tune the zoom.</p>
      <div className="mb-2 flex items-center justify-between">
        <span className="inline-flex items-center gap-2 text-sm font-semibold text-foreground-600">
          <i className="ri-zoom-in-line text-base" aria-hidden="true" />Zoom
        </span>
        <span className="rounded-full bg-background-100 px-2.5 py-1 text-xs font-semibold text-foreground-500">{Math.round(z * 100)}%</span>
      </div>
      <ZoomControls zoom={z} onZoomChange={onZoomChange} logo />
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={() => {
            onPositionChange(centered.position);
            onZoomChange(1);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50 hover:text-primary-800 cursor-pointer"
        >
          <i className="ri-restart-line text-sm" aria-hidden="true" />Reset position
        </button>
      </div>
    </>
  );
}

export default function PositionPicker(props) {
  return (
    <div className="mt-3 rounded-2xl border border-background-200/80 bg-background-50/70 p-4 sm:p-5">
      {props.shape === "logo" ? <LogoPicker {...props} /> : <CoverPicker key={props.src} {...props} />}
    </div>
  );
}
