import { useEffect, useState } from "react";

const FIELD_SELECTOR = "input:not([type='hidden']):invalid, select:invalid, textarea:invalid";

function fieldLabel(field) {
  const labelledBy = field.getAttribute("aria-label") || field.labels?.[0]?.textContent || field.placeholder || "This field";
  return labelledBy.replace(/\s*\*\s*$/, "").replace(/\s+Required\s*$/i, "").trim() || "This field";
}

function markInvalidFields(form) {
  const invalidFields = [...form.querySelectorAll(FIELD_SELECTOR)].filter((field) => !field.disabled);
  const invalidSet = new Set(invalidFields);

  form.querySelectorAll("[data-native-required-invalid='true']").forEach((field) => {
    if (invalidSet.has(field)) return;
    field.removeAttribute("data-native-required-invalid");
    if (field.getAttribute("aria-invalid") === "true") field.removeAttribute("aria-invalid");
  });

  invalidFields.forEach((field) => {
    field.dataset.nativeRequiredInvalid = "true";
    field.setAttribute("aria-invalid", "true");
  });

  if (invalidFields.length) form.dataset.requiredAttempted = "true";
  else form.removeAttribute("data-required-attempted");

  return invalidFields;
}

export default function RequiredFieldValidation() {
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let scheduledForm = null;
    let scheduledFrame = 0;

    const announceForm = (form, focusFirst = false) => {
      scheduledForm = form;
      if (scheduledFrame) return;
      scheduledFrame = window.requestAnimationFrame(() => {
        scheduledFrame = 0;
        const currentForm = scheduledForm;
        scheduledForm = null;
        if (!currentForm?.isConnected) return;
        const invalidFields = markInvalidFields(currentForm);
        if (!invalidFields.length) {
          setNotice("");
          return;
        }
        const first = invalidFields[0];
        const message = invalidFields.length === 1
          ? `${fieldLabel(first)} is required.`
          : "Complete the highlighted required fields before continuing.";
        setNotice(message);
        if (focusFirst) {
          first.focus({ preventScroll: true });
          const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
          first.scrollIntoView?.({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
        }
      });
    };

    const handleInvalid = (event) => {
      const form = event.target?.form;
      if (!form) return;
      event.preventDefault();
      announceForm(form, true);
    };

    const handleCorrection = (event) => {
      const form = event.target?.form;
      if (!form?.dataset.requiredAttempted) return;
      announceForm(form, false);
    };

    document.addEventListener("invalid", handleInvalid, true);
    document.addEventListener("input", handleCorrection, true);
    document.addEventListener("change", handleCorrection, true);
    return () => {
      document.removeEventListener("invalid", handleInvalid, true);
      document.removeEventListener("input", handleCorrection, true);
      document.removeEventListener("change", handleCorrection, true);
      if (scheduledFrame) window.cancelAnimationFrame(scheduledFrame);
    };
  }, []);

  if (!notice) return null;
  return (
    <div className="c767-required-notice" role="alert" aria-live="assertive">
      <i className="ri-error-warning-fill" aria-hidden="true" />
      <span>{notice}</span>
    </div>
  );
}
