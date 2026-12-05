import { FormField, Select } from "../ui/FormField";

const commonTimezones = [
  "America/Dominica",
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Port_of_Spain",
  "Europe/London",
  "Europe/Paris",
  "Asia/Tokyo",
  "Australia/Sydney",
];
const timezones = new Set([...commonTimezones, ...(Intl.supportedValuesOf?.("timeZone") ?? [])]);

export default function BookingTimezoneSelect({ id, label, defaultLabel, defaultTimezone, value, onChange, disabled, describedBy }) {
  const options = value && !timezones.has(value) ? [value, ...timezones] : [...timezones];
  return (
    <FormField label={label} htmlFor={id}>
      <Select id={id} value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} aria-describedby={describedBy}>
        <option value="">{defaultLabel}</option>
        {options.filter((zone) => zone !== defaultTimezone || zone === value).map((zone) => (
          <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>
        ))}
      </Select>
    </FormField>
  );
}
