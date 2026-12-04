import { useState } from "react";

/**
 * Simple color picker — preset colors + custom picker.
 */
export default function ColorPickerPanel({
  colorPalette,
  currentColor,
  onColorChange,
}) {
  const [hexDraft, setHexDraft] = useState(null);
  const pickColor = (color) => {
    setHexDraft(null);
    onColorChange(color);
  };

  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-background-300 mb-3">
        Pick a color
      </p>

      {/* Preset color grid */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,44px),1fr))] lg:grid-cols-6 gap-1.5 mb-4">
        {colorPalette.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Color ${c}`}
            aria-pressed={currentColor === c}
            onClick={() => pickColor(c)}
            className={`min-h-11 lg:min-h-0 aspect-square rounded-lg border-2 cursor-pointer transition-all hover:scale-105 ${
              currentColor === c
                ? "border-primary-400 ring-2 ring-primary-300"
                : "border-background-700 hover:border-background-600"
            }`}
            style={{ backgroundColor: c }}
            title={c}
          />
        ))}
      </div>

      {/* Custom color picker */}
      <div>
        <label htmlFor="custom-color" className="text-xs font-semibold text-background-300 block mb-2">
          Or pick custom
        </label>
        <div className="flex gap-2">
          <input
            id="custom-color"
            type="color"
            value={currentColor}
            onChange={(e) => pickColor(e.target.value)}
            className="h-11 w-14 lg:h-10 rounded-lg border border-background-700 cursor-pointer"
          />
          <input
            type="text"
            aria-label="Hex color"
            spellCheck={false}
            autoCapitalize="off"
            value={hexDraft ?? currentColor}
            onChange={(e) => {
              const value = e.target.value;
              setHexDraft(value);
              if (/^#[0-9A-Fa-f]{6}$/.test(value)) onColorChange(value.toLowerCase());
            }}
            onBlur={() => setHexDraft(null)}
            maxLength="7"
            placeholder="#000000"
            className="min-w-0 flex-1 px-2 py-2 text-xs rounded-lg border border-background-700 bg-background-800 font-mono text-background-50 placeholder-background-500 focus:outline-none focus:border-primary-500"
          />
        </div>
      </div>
    </div>
  );
}
