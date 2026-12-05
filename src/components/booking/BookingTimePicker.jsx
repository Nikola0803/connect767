import { useEffect, useRef, useState } from "react";
import Button from "../ui/Button";
import { FormField, Select } from "../ui/FormField";

const twoDigits = (number) => String(number).padStart(2, "0");
const hours = Array.from({ length: 12 }, (_, index) => index + 1);
const minutes = Array.from({ length: 60 }, (_, index) => twoDigits(index));

function parseTime(text) {
  const match = /^(\d{1,2}):([0-5]\d)\s*(am|pm)?$/i.exec(text.trim());
  if (!match) return "";
  const [, hour, minute, period] = match;
  const hourNumber = Number(hour);
  if (period && (hourNumber < 1 || hourNumber > 12)) return "";
  if (hourNumber > 23) return "";
  const hour24 = period ? hourNumber % 12 + (period.toLowerCase() === "pm" ? 12 : 0) : hourNumber;
  return `${twoDigits(hour24)}:${minute}`;
}

function displayTime(value) {
  if (!value) return "";
  const [hour, minute] = value.split(":");
  const hour24 = Number(hour);
  return `${twoDigits(hour24 % 12 || 12)}:${minute} ${hour24 < 12 ? "AM" : "PM"}`;
}

export default function BookingTimePicker({ id, value, onChange, "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy }) {
  const [draft, setDraft] = useState(null);
  const [typedTime, setTypedTime] = useState(null);
  const picker = useRef(null);
  const toggle = useRef(null);
  const isOpen = draft !== null;
  const panelId = `${id}-picker`;
  const formatHintId = `${id}-format`;

  useEffect(() => {
    if (!isOpen) return;
    const dismissOutside = (event) => {
      if (!picker.current?.contains(event.target)) setDraft(null);
    };
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [isOpen]);

  const close = () => {
    setDraft(null);
    toggle.current?.focus();
  };

  const open = () => {
    const [hour, minute] = (value || "09:00").split(":");
    const hour24 = Number(hour);
    setDraft({ hour: hour24 % 12 || 12, minute, period: hour24 < 12 ? "AM" : "PM" });
  };

  const apply = () => {
    const hour24 = (draft.hour % 12) + (draft.period === "PM" ? 12 : 0);
    setTypedTime(null);
    onChange(`${twoDigits(hour24)}:${draft.minute}`);
    close();
  };

  return (
    <div
      ref={picker}
      className="relative"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setDraft(null);
      }}
      onKeyDown={(event) => {
        if (isOpen && event.key === "Escape") {
          event.preventDefault();
          close();
        }
      }}
    >
      <div className={`flex min-h-11 items-center gap-1 rounded-lg border bg-background-50 py-1 pl-2.5 pr-1.5 focus-within:ring-2 ${ariaInvalid ? "border-red-500 ring-4 ring-red-100 focus-within:border-red-500 focus-within:ring-red-100" : "border-background-300 focus-within:border-primary-400 focus-within:ring-primary-100"}`}>
        <input
          id={id}
          type="text"
          placeholder="9:00 AM"
          value={typedTime ?? displayTime(value)}
          onChange={(event) => {
            const text = event.target.value;
            setTypedTime(text);
            onChange(parseTime(text));
          }}
          onBlur={() => {
            if (typedTime && parseTime(typedTime)) setTypedTime(null);
          }}
          aria-invalid={ariaInvalid || undefined}
          aria-describedby={[ariaDescribedBy, formatHintId].filter(Boolean).join(" ")}
          required
          className="min-w-0 flex-1 bg-transparent text-sm font-label tabular-nums text-foreground-950 outline-none"
        />
        <span id={formatHintId} className="sr-only">Type a time such as 9:00 AM or 14:00, or use the clock picker.</span>
        <button
          ref={toggle}
          type="button"
          aria-label="Open clock picker"
          aria-expanded={isOpen}
          aria-controls={isOpen ? panelId : undefined}
          onClick={isOpen ? close : open}
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md bg-primary-100 text-lg text-primary-800 hover:bg-primary-200 focus-visible:outline-2 focus-visible:outline-primary-600 aria-expanded:bg-primary-800 aria-expanded:text-white"
        >
          <i className="ri-time-line" aria-hidden="true" />
        </button>
      </div>
      {isOpen && (
        <div
          id={panelId}
          role="group"
          aria-label="Choose a time"
          className="absolute right-0 top-full z-20 mt-2 w-[min(17rem,calc(100vw-4rem))] rounded-2xl border border-primary-200 bg-background-50 p-3 shadow-lg"
        >
          <div className="mb-3 flex items-center justify-center gap-2 rounded-xl bg-primary-50 py-2.5 font-semibold tabular-nums text-primary-950">
            <span className="text-2xl tracking-tight">{draft.hour}:{draft.minute}</span>
            <span className="rounded-md bg-primary-100 px-2 py-1 text-xs text-primary-800">{draft.period}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <FormField label="Hour" htmlFor={`${id}-hour`}>
              <Select id={`${id}-hour`} autoFocus value={draft.hour} onChange={(event) => setDraft({ ...draft, hour: Number(event.target.value) })}>
                {hours.map((hour) => <option key={hour} value={hour}>{hour}</option>)}
              </Select>
            </FormField>
            <FormField label="Minute" htmlFor={`${id}-minute`}>
              <Select id={`${id}-minute`} value={draft.minute} onChange={(event) => setDraft({ ...draft, minute: event.target.value })}>
                {minutes.map((minute) => <option key={minute} value={minute}>{minute}</option>)}
              </Select>
            </FormField>
          </div>
          <div role="group" aria-label="AM or PM" className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-background-100 p-1">
            {["AM", "PM"].map((period) => (
              <button
                key={period}
                type="button"
                aria-pressed={draft.period === period}
                onClick={() => setDraft({ ...draft, period })}
                className="cursor-pointer rounded-md py-1.5 text-sm font-semibold text-foreground-700 hover:bg-background-50 focus-visible:outline-2 focus-visible:outline-primary-600 aria-pressed:bg-primary-800 aria-pressed:text-white"
              >
                {period}
              </button>
            ))}
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={close}>Cancel</Button>
            <Button size="sm" onClick={apply}>Set time</Button>
          </div>
        </div>
      )}
    </div>
  );
}
