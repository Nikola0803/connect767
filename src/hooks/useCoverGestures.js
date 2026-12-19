import { useEffect, useEffectEvent, useRef } from "react";
import { clampZoom, formatPosition, positionToPercent, ZOOM_MIN } from "../lib/imagePosition";

function midpoint(points) {
  const [a, b = a] = points.values();
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

/** The manual cover editor is the only surface that should intercept gestures. */
export default function useCoverGestures({ src, naturalRatio, position, zoom, onChange }) {
  const ref = useRef(null);
  const pointers = useRef(new Map());
  const start = useRef(null);

  // Calculate each move from the original pixels so percentage rounding never
  // eats a series of small movements. Rebase when a finger joins or leaves.
  function snapshot(point) {
    const { width, height, left, top } = ref.current.getBoundingClientRect();
    const ratio = naturalRatio > 0 ? naturalRatio : width / height;
    const w = Math.max(width, height * ratio);
    const h = Math.max(height, width / ratio);
    const z = clampZoom(zoom);
    const p = positionToPercent(position);
    return {
      ...point, width, height, w, h, z,
      anchorX: point.x - left, anchorY: point.y - top,
      cropX: (w * z - width) * p.x / 100,
      cropY: (h * z - height) * p.y / 100,
    };
  }

  function move(origin, point, scale) {
    const { width, height, w, h, z, cropX, cropY, anchorX, anchorY } = origin;
    let x = cropX - (point.x - origin.x);
    let y = cropY - (point.y - origin.y);
    // At exact fit, add just enough symmetric bleed for the desired pan.
    // A chosen zoom above 100% stays fixed while dragging.
    const extra = z === ZOOM_MIN && scale == null
      ? 2 * Math.max(0, -x / w, (x + width - w) / w, -y / h, (y + height - h) / h)
      : 0;
    const next = clampZoom(scale == null ? z + extra : z * scale);
    // Zoom around the cursor or pinch midpoint, even when it moves.
    x += (next - z) * (scale == null ? w / 2 : (cropX + anchorX) / z);
    y += (next - z) * (scale == null ? h / 2 : (cropY + anchorY) / z);
    const percent = (offset, overflow) => overflow > 0 ? 100 * offset / overflow : 50;
    onChange({
      position: formatPosition(percent(x, w * next - width), percent(y, h * next - height)),
      zoom: next,
    });
  }

  function onPointerDown(e) {
    const points = pointers.current;
    if (e.button !== 0 || points.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    start.current = snapshot(midpoint(points));
  }

  function onPointerMove(e) {
    const points = pointers.current;
    const previous = points.get(e.pointerId);
    if (!previous || (previous.x === e.clientX && previous.y === e.clientY)) return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const point = midpoint(points);
    const origin = start.current;
    move(origin, point, points.size === 2 ? point.distance / Math.max(1, origin.distance) : null);
  }

  function release(e) {
    const points = pointers.current;
    if (points.delete(e.pointerId)) start.current = points.size ? snapshot(midpoint(points)) : null;
  }

  const wheel = useEffectEvent((e) => {
    if (!e.deltaY || pointers.current.size) return;
    e.preventDefault();
    const point = { x: e.clientX, y: e.clientY };
    move(snapshot(point), point, Math.exp(-e.deltaY * (e.deltaMode ? 0.04 : 0.0015)));
  });

  useEffect(() => {
    const frame = ref.current;
    const points = pointers.current;
    const handleWheel = (e) => wheel(e);
    frame.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      frame.removeEventListener("wheel", handleWheel);
      points.clear();
    };
  }, [src]);

  function onKeyDown(e) {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    const { x, y } = positionToPercent(position);
    const z = clampZoom(zoom);
    const step = e.shiftKey ? 10 : 5;
    const dx = e.key === "ArrowLeft" ? step : e.key === "ArrowRight" ? -step : 0;
    const dy = e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0;
    const delta = e.key === "+" || e.key === "=" ? 0.1 : e.key === "-" ? -0.1 : 0;
    if (!dx && !dy && !delta) return;
    e.preventDefault();
    onChange({
      position: formatPosition(x + dx, y + dy),
      zoom: delta ? clampZoom(z + delta) : Math.max(z, 1.1),
    });
  }

  return {
    ref, onPointerDown, onPointerMove, onPointerUp: release,
    onPointerCancel: release, onLostPointerCapture: release, onKeyDown,
  };
}
