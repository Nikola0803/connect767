import { useEffect, useRef, useState } from "react";

function statusMessage({ device, account, online, conflict }) {
  if (device === "error") return "Draft could not be saved on this device. Keep this page open.";
  if (device === "photos") return "Photos could not be saved on this device. Keep this page open and retry Save & exit.";
  if (account === "uploading" && online) return "Uploading photos to your account… You can keep editing.";
  if (device === "saving" || account === "saving") return "Saving draft…";
  if (!online) return "Offline — changes saved on this device.";
  if (conflict) return "Saved on this device. Account sync paused for review.";
  if (account === "failed") return "Account synchronization failed. Saved on this device.";
  if (account === "pending") return "Listing details saved to your account. Photos pending upload.";
  if (account === "saved") return "Draft successfully synchronized with your account.";
  if (account === "merged") return "Changes from your account were merged. Review before submitting.";
  return "Draft saved on this device.";
}

const fieldLabel = (key) => ({
  businessName: "Listing name", category: "Industry", media: "Photos and positioning", tier: "Listing plan",
  bookingEnabled: "Booking settings",
}[key] || key.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()));

function Version({ field, form }) {
  if (field === "bookingEnabled") {
    return <>
      {form.bookingEnabled ? "Enabled" : "Disabled"}
      <span className="block text-xs">{[form.bookingType, form.bookingDurationMinutes && form.bookingDurationMinutes + " min",
        form.bookingPrice && "$" + form.bookingPrice, form.bookingPriceUnit, form.bookingRentalRateUnit].filter(Boolean).join(" · ")}</span>
      {form.bookingRateRules?.map((rule, index) => (
        <span key={index} className="block text-xs">
          {rule.label} {rule.startDate} – {rule.endDate} · ${(Number(rule.priceCents) / 100).toFixed(2)}
        </span>
      ))}
    </>;
  }
  if (field === "media") {
    const images = [form.logoPreview, form.photoPreview, ...(form.galleryPreviews || [])].filter(Boolean);
    if (!images.length) return "No photos";
    return <span className="flex flex-wrap gap-1">
      {images.map((src, i) => <span key={i} className="max-w-full text-xs">
        <img src={src} alt={form.galleryAltByUrl?.[src] || `Photo ${i + 1}`} className="size-16 rounded-md object-contain" />
        {form.galleryAltByUrl?.[src]}
      </span>)}
      <span className="w-full text-xs">Logo {form.logoPosition || "center"} ×{form.logoZoom || 1}.
        {" "}Cover {form.coverPosition || "center"} ×{form.coverZoom || 1} {form.coverFit}.</span>
    </span>;
  }
  const value = form[field];
  if (value === null || value === "" || value === undefined) return "Empty";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function DraftConflict({ conflict, form, resolve }) {
  const [choices, setChoices] = useState({});
  const heading = useRef(null);
  const { keys, remote } = conflict;
  const all = (source) => Object.fromEntries(keys.map((field) => [field, source]));
  useEffect(() => {
    heading.current?.focus();
    heading.current?.scrollIntoView({ block: "center" });
  }, []);
  return (
    <section className="mt-3 space-y-3 rounded-xl border border-primary-200 bg-primary-50 p-4 text-sm text-foreground-900" aria-labelledby="draft-conflict">
      <h2 id="draft-conflict" role="alert" tabIndex={-1} ref={heading} className="scroll-mt-28 font-semibold">
        Newer changes found on another device
      </h2>
      <p>Choose which version to keep for each change. Other edits will be combined where possible.</p>
      {keys.map((field) => (
        <fieldset key={field} className="min-w-0">
          <legend className="mb-1 font-semibold">{fieldLabel(field)}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {[["local", "This device", form], ["remote", "Latest account version", remote.form]].map(([key, label, version]) => (
              <label key={key} className="flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border border-primary-200 bg-background-50 p-3">
                <input type="radio" name={field} checked={choices[field] === key} aria-label={label}
                  onChange={() => setChoices((previous) => ({ ...previous, [field]: key }))} className="mt-1 shrink-0 accent-primary-700" />
                <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <span className="mb-1 block font-semibold">{label}</span>
                  <Version field={field} form={version} />
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <button type="button" className="min-h-11 font-semibold text-primary-800 underline" onClick={() => setChoices(all("local"))}>Keep my changes</button>
        <button type="button" className="min-h-11 font-semibold text-primary-800 underline" onClick={() => setChoices(all("remote"))}>Use account changes</button>
        <button type="button" className="min-h-11 rounded-lg bg-primary-700 px-4 font-semibold text-white disabled:opacity-50"
          disabled={!keys.every((key) => choices[key])} onClick={() => resolve(choices)}>Apply choices</button>
      </div>
    </section>
  );
}

export default function ListingDraftStatus({ sync, form, disabled, onExit }) {
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-foreground-600">
        <p role="status" aria-atomic="true">{statusMessage(sync)}</p>
        <button type="button" onClick={onExit} disabled={disabled || Boolean(sync.conflict || sync.missing)}
          className="inline-flex min-h-11 items-center font-semibold text-primary-800 underline underline-offset-4 disabled:opacity-50">Save &amp; exit</button>
        {(form.bookingEnabled || form.sellProducts) && (
          <p className="w-full">For privacy, re-enter unsaved payout details and private meeting details when you resume.</p>
        )}
      </div>
      {sync.missing && (
        <div role="alert" className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-sm">
          Some new photos could not be saved on this device. Existing account photos are protected.
          <button type="button" onClick={sync.continueWithoutMissing}
            className="block min-h-11 text-left font-semibold text-primary-800 underline">Continue and reselect missing photos</button>
        </div>
      )}
      {sync.conflict && <DraftConflict key={sync.conflict.remote.revision} conflict={sync.conflict} form={form} resolve={sync.resolve} />}
    </>
  );
}
