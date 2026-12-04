import { cloneElement, isValidElement, useId, useState } from "react";

const baseFieldClass =
  "min-w-0 w-full px-3.5 py-2.5 text-sm rounded-lg border border-background-300 bg-background-50 text-foreground-950 placeholder-foreground-400 focus:outline-none focus:border-primary-400 font-label transition-colors disabled:opacity-60 disabled:cursor-not-allowed sm:px-4";

export function RequiredIndicator({ className = "" }) {
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full bg-accent-50 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.08em] text-accent-700 ${className}`}>
      Required
    </span>
  );
}

export function FormField({ label, htmlFor, hint, error, required, children }) {
  const generatedErrorId = useId();
  const childRequired = isValidElement(children) && Boolean(children.props.required);
  const isRequired = required ?? childRequired;
  const control = error && isValidElement(children)
    ? cloneElement(children, {
        "aria-invalid": true,
        "aria-describedby": [children.props["aria-describedby"], generatedErrorId].filter(Boolean).join(" "),
      })
    : children;
  return (
    <div data-form-field>
      {label && (
        <label htmlFor={htmlFor} className="block text-sm font-semibold text-foreground-800 mb-1.5">
          {label}
          {isRequired && (
            <span className="c767-required-marker text-red-600 ml-0.5" aria-hidden="true" />
          )}
        </label>
      )}
      {control}
      {hint && !error && <p className="mt-1.5 hidden text-xs text-foreground-500 font-label sm:block">{hint}</p>}
      {error && <p id={generatedErrorId} role="alert" className="mt-1.5 text-xs font-semibold text-red-700 font-label">{error}</p>}
    </div>
  );
}

export function Input({ className = "", icon, error, type, ...props }) {
  const [visible, setVisible] = useState(false);
  const isPassword = type === "password";
  const effectiveType = isPassword ? (visible ? "text" : "password") : type;
  const invalid = Boolean(error) || props["aria-invalid"] === true || props["aria-invalid"] === "true";

  if (icon || isPassword) {
    return (
      <div className="relative">
        {icon && (
          <i
            className={`${icon} absolute left-3.5 top-1/2 -translate-y-1/2 text-foreground-500 text-sm`}
          />
        )}
        <input
          type={effectiveType}
          aria-invalid={invalid || undefined}
          className={`${baseFieldClass} ${icon ? "pl-10 sm:pl-10" : ""} ${
            isPassword ? "pr-10 sm:pr-10" : ""
          } ${invalid ? "border-red-500 ring-4 ring-red-100 shadow-[0_0_0_1px_rgba(220,38,38,0.35),0_6px_18px_rgba(220,38,38,0.1)]" : ""} ${className}`}
          {...props}
        />
        {isPassword && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? "Hide password" : "Show password"}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-foreground-500 hover:text-foreground-800 text-sm cursor-pointer"
          >
            <i className={visible ? "ri-eye-off-line" : "ri-eye-line"} />
          </button>
        )}
      </div>
    );
  }
  return (
    <input
      type={type}
      aria-invalid={invalid || undefined}
      className={`${baseFieldClass} ${invalid ? "border-red-500 ring-4 ring-red-100 shadow-[0_0_0_1px_rgba(220,38,38,0.35),0_6px_18px_rgba(220,38,38,0.1)]" : ""} ${className}`}
      {...props}
    />
  );
}

/**
 * Multi-line input, vertically resizable by default.
 *
 * These were locked to `resize-none`, which meant a long description had to be
 * written through a four-line slot — the grab handle browsers give you for
 * free was being switched off. Vertical only: horizontal dragging breaks the
 * surrounding grid layouts.
 *
 * Pass `resizable={false}` where a fixed height genuinely matters.
 */
export function Textarea({ className = "", error, resizable = true, ...props }) {
  const invalid = Boolean(error) || props["aria-invalid"] === true || props["aria-invalid"] === "true";
  return (
    <textarea
      aria-invalid={invalid || undefined}
      className={`${baseFieldClass} ${resizable ? "resize-y min-h-[80px]" : "resize-none"} ${
        invalid ? "border-red-500 ring-4 ring-red-100 shadow-[0_0_0_1px_rgba(220,38,38,0.35),0_6px_18px_rgba(220,38,38,0.1)]" : ""
      } ${className}`}
      {...props}
    />
  );
}

export function Select({ className = "", children, error, ...props }) {
  const invalid = Boolean(error) || props["aria-invalid"] === true || props["aria-invalid"] === "true";
  return (
    <select
      aria-invalid={invalid || undefined}
      className={`${baseFieldClass} cursor-pointer ${invalid ? "border-red-500 ring-4 ring-red-100 shadow-[0_0_0_1px_rgba(220,38,38,0.35),0_6px_18px_rgba(220,38,38,0.1)]" : ""} ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}
