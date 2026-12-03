import { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";

const money = (value) => new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
}).format(Number(value) || 0);

const addressLines = (shipping) => [
  shipping.company,
  shipping.address1,
  shipping.address2,
  [shipping.city, shipping.state, shipping.postcode].filter(Boolean).join(", "),
  shipping.country,
].filter(Boolean);

export default function PrintableUniformQuote({
  open, onClose, onEmail, emailing, emailStatus, sourceLabel = "Custom Uniform Studio", quoteReference, templateName, sportLabel, fitType, kitType,
  collar, sleeve, logoApplication, unitCount, roster, supporterCount,
  orderDesignCount, artworkCount, contact, shipping, lineItems, totals,
}) {
  const visible = open && Boolean(totals);
  const issuedDate = useMemo(() => new Date(), [open, quoteReference]);
  const validUntil = useMemo(() => {
    const date = new Date(issuedDate);
    date.setDate(date.getDate() + 14);
    return date;
  }, [issuedDate]);

  const issuedStamp = [
    issuedDate.getFullYear(),
    String(issuedDate.getMonth() + 1).padStart(2, "0"),
    String(issuedDate.getDate()).padStart(2, "0"),
  ].join("-");
  const printTitle = `Connect767-Official-Quote-${issuedStamp}-${quoteReference}`;

  useEffect(() => {
    if (!visible) return;
    const pageTitle = document.title;
    document.title = printTitle;
    return () => {
      if (document.title === printTitle) document.title = pageTitle;
    };
  }, [visible, printTitle]);

  if (!visible) return null;

  const customerName = contact.name || `${shipping.firstName || ""} ${shipping.lastName || ""}`.trim();
  const customerEmail = contact.email || shipping.email;
  const customerPhone = contact.phone || shipping.phone;
  const deliveryMethod = shipping.fulfillmentMethod === "local-pickup"
    ? "Local Pickup in Dominica"
    : totals.shippingLabel || "Shipping";

  return createPortal(
    <div className="quote-preview-backdrop fixed inset-0 z-[100] overflow-y-auto bg-[#001f12]/75 p-3 sm:p-7" role="dialog" aria-modal="true" aria-labelledby="uniform-quote-title">
      <style>{`
        @page { size: A4; margin: 12mm; }
        @media print {
          html:has(> body > .quote-preview-backdrop), body:has(> .quote-preview-backdrop) {
            min-height: 0 !important; overflow: visible !important; background: #fff !important;
          }
          body:has(> .quote-preview-backdrop) > :not(.quote-preview-backdrop) { display: none !important; }
          .quote-preview-backdrop { position: static !important; overflow: visible !important; padding: 0 !important; background: #fff !important; }
          .quote-preview-controls { display: none !important; }
          .c767-print-quote {
            max-width: none !important; min-height: 0 !important; margin: 0 !important;
            overflow: visible !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important;
            -webkit-print-color-adjust: exact; print-color-adjust: exact;
          }
          .c767-print-quote :is(header, tr, footer) { break-inside: avoid; }
          .c767-print-quote h2 { break-after: avoid; }
          .c767-print-quote tbody td { padding-block: 0.375rem; }
        }
      `}</style>

      <div className="quote-preview-controls sticky top-0 z-10 mx-auto mb-3 flex max-w-[794px] items-center justify-between rounded-2xl bg-white px-4 py-3 shadow-xl">
        <div>
          <p className="text-sm font-bold text-foreground-900">Official Quote Preview</p>
          <p className="text-[11px] text-foreground-500">Review the official quote, then print or save it as a PDF.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-background-200 px-4 py-2 text-xs font-semibold text-foreground-700">Close</button>
          <button type="button" onClick={onEmail} disabled={emailing} className="rounded-xl border border-primary-300 bg-primary-50 px-4 py-2 text-xs font-semibold text-primary-800 disabled:cursor-wait disabled:opacity-60"><i className={`${emailing ? "ri-loader-4-line animate-spin" : "ri-mail-send-line"} mr-1.5`} aria-hidden="true" />{emailing ? "Emailing…" : "Email Official Quote"}</button>
          <button type="button" onClick={() => window.print()} className="rounded-xl bg-primary-700 px-4 py-2 text-xs font-semibold text-white shadow-sm"><i className="ri-printer-line mr-1.5" aria-hidden="true" />Print / Save PDF</button>
        </div>
      </div>
      {emailStatus && <p role="status" className={`quote-preview-controls sticky top-[76px] z-10 mx-auto mb-3 max-w-[794px] rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-lg ${emailStatus.type === "success" ? "border-primary-200 bg-primary-50 text-primary-900" : "border-accent-300 bg-accent-50 text-accent-800"}`}>{emailStatus.message}</p>}

      <article className="c767-print-quote mx-auto min-h-[1123px] max-w-[794px] overflow-hidden rounded-sm bg-white text-[#18231d] shadow-2xl">
        <header className="border-b-[5px] border-[#ef5a3c] bg-[#00391f] px-9 py-7 text-white sm:px-12 print:py-5">
          <div className="flex items-start justify-between gap-6">
            <div className="flex items-center gap-4">
              <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white p-2"><img src="/connect767-ai-logo-transparent.png" alt="Connect767" className="h-full w-full object-contain" /></span>
              <div><p className="font-heading text-2xl font-bold">Connect767</p><p className="mt-0.5 text-xs uppercase tracking-[0.2em] text-[#aee6c9]">Custom Uniforms</p></div>
            </div>
            <div className="text-right text-[11px] leading-5 text-white/85"><p className="font-bold text-white">connect767.com</p><p>support@connect767.com</p><p>862-253-2076</p></div>
          </div>
        </header>

        <div className="px-9 py-8 sm:px-12 print:py-5">
          <section className="flex flex-col justify-between gap-5 border-b border-[#dce5df] pb-6 sm:flex-row sm:items-start print:pb-4">
            <div><p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#087743]">{sourceLabel}</p><h1 id="uniform-quote-title" className="mt-1 font-heading text-4xl font-semibold text-[#082b1b]">Uniform Quote</h1><p className="mt-2 max-w-md text-xs leading-5 text-[#5d6862]">Prepared from your Connect767 {sourceLabel} order.</p></div>
            <dl className="grid grid-cols-[auto_auto] gap-x-5 gap-y-1.5 rounded-xl bg-[#f4f7f5] px-4 py-3 text-[11px]">
              <dt className="font-semibold text-[#647069]">Quote</dt><dd className="text-right font-bold">{quoteReference}</dd>
              <dt className="font-semibold text-[#647069]">Issued</dt><dd className="text-right">{issuedDate.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</dd>
              <dt className="font-semibold text-[#647069]">Valid Until</dt><dd className="text-right">{validUntil.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</dd>
            </dl>
          </section>

          <section className="grid gap-6 border-b border-[#dce5df] py-6 sm:grid-cols-2 print:py-4">
            <div><h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#087743]">Prepared For</h2><p className="mt-2 text-base font-bold text-[#112b1e]">{customerName || "Customer"}</p>{contact.club && <p className="text-xs text-[#5d6862]">{contact.club}</p>}{customerEmail && <p className="mt-1 text-xs text-[#5d6862]">{customerEmail}</p>}{customerPhone && <p className="text-xs text-[#5d6862]">{customerPhone}</p>}</div>
            <div><h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#087743]">Delivery</h2><p className="mt-2 text-sm font-bold text-[#112b1e]">{deliveryMethod}</p><div className="mt-1 text-xs leading-5 text-[#5d6862]">{addressLines(shipping).map((line) => <p key={line}>{line}</p>)}</div></div>
          </section>

          <section className="border-b border-[#dce5df] py-6 print:py-4">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#087743]">Design &amp; Production Summary</h2>
            <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
              {[["Design", templateName || "Custom Design"], ["Sport", sportLabel], ["Fit Type", fitType || "As selected"], ["Kit", kitType], ["Collar", collar], ["Sleeve", sleeve], ["Logo Finish", logoApplication], ["Order", `${orderDesignCount} design${orderDesignCount === 1 ? "" : "s"} · ${unitCount} kit${unitCount === 1 ? "" : "s"}`]].map(([label, value]) => <div key={label}><p className="text-[9px] font-bold uppercase tracking-wide text-[#88918c]">{label}</p><p className="mt-0.5 text-xs font-semibold text-[#24382d]">{value || "—"}</p></div>)}
            </div>
            <p className="mt-4 rounded-lg bg-[#f4f7f5] px-3 py-2 text-[10px] text-[#5d6862]">Roster: {roster.length} line{roster.length === 1 ? "" : "s"} · Supporter jerseys: {supporterCount} · Uploaded/placed artwork: {artworkCount}</p>
          </section>

          <section className="py-6 print:py-4">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#087743]">Quote Details</h2>
            <table className="mt-3 w-full border-collapse text-xs">
              <thead><tr className="border-y border-[#dce5df] bg-[#f4f7f5] text-left text-[10px] uppercase tracking-wide text-[#617068]"><th className="px-3 py-2.5">Description</th><th className="px-3 py-2.5 text-center">Qty</th><th className="px-3 py-2.5 text-right">Unit Price</th><th className="px-3 py-2.5 text-right">Amount</th></tr></thead>
              <tbody>{lineItems.map((item) => <tr key={item.key} className="border-b border-[#e7ede9]"><td className="px-3 py-3 font-semibold text-[#24382d]">{item.label}</td><td className="px-3 py-3 text-center text-[#5d6862]">{item.quantity || "—"}</td><td className="px-3 py-3 text-right text-[#5d6862]">{item.unitPrice == null ? "—" : money(item.unitPrice)}</td><td className="px-3 py-3 text-right font-semibold">{money(item.total)}</td></tr>)}</tbody>
            </table>
            <div className="ml-auto mt-5 max-w-xs space-y-2 text-xs print:break-inside-avoid">
              <div className="flex justify-between"><span className="text-[#5d6862]">Subtotal</span><span>{money(totals.subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-[#5d6862]">Tax</span><span>{money(totals.tax)}</span></div>
              <div className="flex justify-between"><span className="text-[#5d6862]">{totals.shippingLabel || "Shipping"}</span><span>{money(totals.shipping)}</span></div>
              {totals.designerFee > 0 && <div className="flex justify-between"><span className="text-[#5d6862]">{totals.designerFeeLabel || "Connect767 Design Fee"}</span><span>{money(totals.designerFee)}</span></div>}
              <div className="flex justify-between border-t-2 border-[#082b1b] pt-3 text-lg font-bold text-[#082b1b]"><span>Total</span><span>{money(totals.total)} USD</span></div>
            </div>
          </section>

          {contact.notes && <section className="mb-5 rounded-xl border border-[#dce5df] bg-[#f8faf9] p-4"><h2 className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#087743]">Order Notes</h2><p className="mt-1.5 whitespace-pre-wrap text-xs leading-5 text-[#5d6862]">{contact.notes}</p></section>}
          <footer className="rounded-xl border border-[#f0d8ce] bg-[#fff7f3] p-4 text-[10px] leading-5 text-[#6a4b3e]"><p className="font-bold text-[#9d3e2c]">Official Quote Terms</p><p>This quote is valid for 14 days and is subject to final artwork approval, availability and payment confirmation. Shipping, taxes and design fees shown above are based on the supplied delivery details. Government customs duties, taxes or assessments charged to release an international shipment remain the customer’s responsibility. Custom and predesigned uniforms are non-refundable.</p></footer>
        </div>
      </article>
    </div>,
    document.body,
  );
}
