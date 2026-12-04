import { useEffect, useRef } from "react";
import ProductDraggableLayer from "../ProductDraggableLayer";

// Fixed capture resolution — independent of screen size so the 3D texture
// stays crisp regardless of the visitor's viewport, and matches the flat
// stage's 4:5 aspect ratio (see ProductStage.jsx) so layer x/y percentages
// line up exactly between the 2D editor and the 3D preview.
const CAPTURE_W = 900;
const CAPTURE_H = 1125;
const DEBOUNCE_MS = 220;

/**
 * Invisible, off-screen render of each placement's layers, captured to a
 * canvas and handed to the 3D preview as a texture (see Product3DStage /
 * DesignPlane). Reuses the exact same ProductDraggableLayer component the
 * visible 2D editor uses (in its static, unselected form) so the 3D
 * preview can never drift from what the customer actually designed —
 * curved text, outlines, drop shadows, uploaded art all come along for
 * free instead of needing a parallel 3D text/graphics implementation.
 */
export default function DesignCapture({ layers, placements, onTextureUpdate }) {
  const stageRefs = useRef({});

  useEffect(() => {
    if (!layers.length) return;
    let active = true;
    const viewsWithLayers = placements.filter((p) => layers.some((l) => l.view === p.key));
    const timer = setTimeout(async () => {
      try {
        const { toCanvas } = await import("html-to-image");
        for (const p of viewsWithLayers) {
          if (!active) return;
          const node = stageRefs.current[p.key];
          if (!node) continue;
          const canvas = await toCanvas(node, { pixelRatio: 1, skipFonts: true, width: CAPTURE_W, height: CAPTURE_H }).catch(() => null);
          if (active && canvas) onTextureUpdate(p.key, canvas);
        }
      } catch {
        // An unavailable capture library does not interrupt the 3D preview.
      }
    }, DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [layers, placements, onTextureUpdate]);

  return (
    <div aria-hidden inert style={{ position: "fixed", top: 0, left: 0, width: 0, height: 0, overflow: "hidden" }}>
      {placements.map((p) => (
        <div
          key={p.key}
          ref={(el) => {
            stageRefs.current[p.key] = el;
          }}
          style={{ position: "relative", width: CAPTURE_W, height: CAPTURE_H }}
        >
          {layers
            .filter((l) => l.view === p.key)
            .map((layer) => (
              <ProductDraggableLayer
                key={layer.id}
                layer={{ ...layer, autoEdit: false }}
                stageRef={{ current: stageRefs.current[p.key] }}
                selected={false}
                onSelect={() => {}}
                onChange={() => {}}
              />
            ))}
        </div>
      ))}
    </div>
  );
}
