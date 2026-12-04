import { useId, useState } from "react";
import Button from "../ui/Button";
import { FormField, Input, Select } from "../ui/FormField";
import BookingTimezoneSelect from "./BookingTimezoneSelect";

const unitMinutes = { minutes: 1, hours: 60, days: 1440 };
const presetLabels = {
  15: "15 minutes",
  30: "30 minutes",
  60: "1 hour",
  120: "2 hours",
  360: "6 hours",
  720: "12 hours",
  1440: "24 hours",
  2880: "48 hours",
  4320: "3 days",
  10080: "7 days",
};
const optInChannels = new Set(["sms", "whatsapp", "push", "web_push"]);
const durationLabel = (value) => {
  if (presetLabels[value]) return presetLabels[value];
  const [unit, duration] = Object.entries(unitMinutes).reverse().find(([, factor]) => value % factor === 0);
  const amount = value / duration;
  return `${amount} ${amount === 1 ? unit.slice(0, -1) : unit}`;
};

function CheckOption({ checked, disabled, onChange, children }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-800 has-[:checked]:border-primary-200 has-[:checked]:bg-primary-50">
      <input
        type="checkbox"
        className="size-4 shrink-0 accent-primary-700"
        checked={checked}
        onChange={onChange}
        disabled={disabled}
      />
      <span>{children}</span>
    </label>
  );
}

export default function BookingReminderPreferences({ value, onChange, config, disabled = false, showEvents = false }) {
  const id = useId();
  const [customAmount, setCustomAmount] = useState("");
  const [customUnit, setCustomUnit] = useState("hours");
  const [intervalError, setIntervalError] = useState("");
  if (!config) return null;

  const preferences = value ?? config.defaults ?? {};
  const { enabled, channels = [], intervals = [], quietHours, timezone = "", events = [] } = preferences;
  const availableChannels = config.channels ?? [];
  const availableIntervals = config.intervals ?? [];
  const maxIntervals = config.maxIntervals ?? availableIntervals.length;
  const maxIntervalMinutes = config.maxIntervalMinutes ?? 43200;
  const minIntervalMinutes = config.minIntervalMinutes ?? 1;
  const atLimit = intervals.length >= maxIntervals;
  const customIntervals = intervals.filter((interval) => !availableIntervals.includes(interval));
  const update = (changes) => onChange({ ...preferences, ...changes });
  const toggle = (list, item) => list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item];
  const updateIntervals = (minutes) => {
    setIntervalError("");
    update({ intervals: toggle(intervals, minutes).sort((a, b) => b - a) });
  };
  const addCustom = () => {
    const minutes = Number(customAmount) * unitMinutes[customUnit];
    if (!Number.isSafeInteger(minutes) || minutes < minIntervalMinutes || minutes > maxIntervalMinutes) {
      setIntervalError(`Enter an interval from ${durationLabel(minIntervalMinutes)} to ${durationLabel(maxIntervalMinutes)}.`);
      return;
    }
    if (intervals.includes(minutes)) {
      setIntervalError("This reminder is already selected.");
      return;
    }
    updateIntervals(minutes);
    setCustomAmount("");
  };

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-4">
      <legend className="sr-only">Booking notification preferences</legend>
      {availableChannels.length > 0 ? (
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold text-foreground-900">Notification channels</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {availableChannels.map(({ id: channel, label }) => (
              <CheckOption
                key={channel}
                checked={channels.includes(channel)}
                onChange={() => update({ channels: toggle(channels, channel) })}
              >
                {optInChannels.has(channel) ? `I agree to receive booking notifications by ${label}` : label}
              </CheckOption>
            ))}
          </div>
        </fieldset>
      ) : <p role="status" className="text-sm text-foreground-600">No notification channels are currently available.</p>}

      {showEvents && Boolean(config.eventOptions?.length) && (
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold text-foreground-900">Booking updates</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {config.eventOptions.map(({ id: event, label }) => (
              <CheckOption key={event} checked={events.includes(event)} onChange={() => update({ events: toggle(events, event) })}>
                {label}
              </CheckOption>
            ))}
          </div>
        </fieldset>
      )}

      <CheckOption checked={Boolean(enabled)} onChange={() => update({ enabled: !enabled })}>
        Send optional reminders
      </CheckOption>

      {enabled && (
        <>
          {(!channels.length || !intervals.length) && (
            <p className="text-xs text-foreground-700">Select a channel and at least one interval to receive reminders.</p>
          )}
          <fieldset className="min-w-0">
            <legend className="text-sm font-semibold text-foreground-900">Remind me before the booking</legend>
            <p className="my-1.5 text-xs text-foreground-600">{intervals.length} of {maxIntervals} selected</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {availableIntervals.map((minutes) => (
                <CheckOption
                  key={minutes}
                  checked={intervals.includes(minutes)}
                  disabled={atLimit && !intervals.includes(minutes)}
                  onChange={() => updateIntervals(minutes)}
                >
                  {durationLabel(minutes)}
                </CheckOption>
              ))}
            </div>
            {customIntervals.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2" aria-label="Selected custom reminders">
                {customIntervals.map((minutes) => (
                  <li key={minutes}>
                    <button
                      type="button"
                      className="min-h-11 cursor-pointer rounded-lg bg-primary-50 px-3 text-sm font-medium text-primary-900"
                      aria-label={`Remove ${durationLabel(minutes)} reminder`}
                      onClick={() => updateIntervals(minutes)}
                    >
                      {durationLabel(minutes)} <span aria-hidden="true">×</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {!atLimit && (
              <div className="mt-3">
                <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                  <FormField label="Custom interval" htmlFor={`${id}-amount`}>
                    <Input
                      id={`${id}-amount`}
                      type="text"
                      inputMode="numeric"
                      value={customAmount}
                      onChange={(event) => { setCustomAmount(event.target.value); setIntervalError(""); }}
                      aria-describedby={intervalError ? `${id}-interval-error` : undefined}
                      aria-invalid={Boolean(intervalError)}
                    />
                  </FormField>
                  <FormField label="Unit" htmlFor={`${id}-unit`}>
                    <Select id={`${id}-unit`} value={customUnit} onChange={(event) => setCustomUnit(event.target.value)}>
                      <option value="minutes">Minutes</option>
                      <option value="hours">Hours</option>
                      <option value="days">Days</option>
                    </Select>
                  </FormField>
                  <Button type="button" size="sm" variant="outline" className="col-span-2 min-h-11 sm:col-span-1" onClick={addCustom}>
                    Add interval
                  </Button>
                </div>
                {intervalError && <p id={`${id}-interval-error`} role="alert" className="mt-2 text-sm text-red-700">{intervalError}</p>}
              </div>
            )}
          </fieldset>

          <fieldset className="min-w-0 space-y-2">
            <legend className="mb-2 text-sm font-semibold text-foreground-900">Quiet hours</legend>
            <CheckOption
              checked={Boolean(quietHours)}
              onChange={() => update({ quietHours: quietHours ? null : { start: "22:00", end: "07:00" } })}
            >
              Pause optional reminders during quiet hours
            </CheckOption>
            {quietHours && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <FormField label="Starts at" htmlFor={`${id}-quiet-start`}>
                    <Input
                      id={`${id}-quiet-start`}
                      type="time"
                      value={quietHours.start}
                      onChange={(event) => update({ quietHours: { ...quietHours, start: event.target.value } })}
                    />
                  </FormField>
                  <FormField label="Ends at" htmlFor={`${id}-quiet-end`}>
                    <Input
                      id={`${id}-quiet-end`}
                      type="time"
                      value={quietHours.end}
                      onChange={(event) => update({ quietHours: { ...quietHours, end: event.target.value } })}
                    />
                  </FormField>
                </div>
                <BookingTimezoneSelect
                  id={`${id}-timezone`}
                  label="Quiet hours time zone"
                  defaultLabel="Use the booking time zone"
                  value={timezone}
                  onChange={(value) => update({ timezone: value })}
                />
              </>
            )}
          </fieldset>
        </>
      )}
    </fieldset>
  );
}
