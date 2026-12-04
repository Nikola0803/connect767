const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function fixedOffsetMinutes(timeZone) {
  const match = /^([+-])([01]\d|2[0-3]):([0-5]\d)$/.exec(timeZone);
  if (!match) return null;
  const [, sign, hours, minutes] = match;
  return (sign === "-" ? -1 : 1) * (60 * Number(hours) + Number(minutes));
}

function zonedDateTime(timeZone, instant) {
  if (!timeZone || !Number.isFinite(instant.getTime())) return "";
  const offset = fixedOffsetMinutes(timeZone);
  if (offset !== null) {
    return new Date(instant.getTime() + offset * MINUTE_MS).toISOString().slice(0, 19);
  }

  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA-u-ca-iso8601-nu-latn", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(instant).map(({ type, value }) => [type, value]));
    return `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  } catch {
    return "";
  }
}

export function zonedMinute(timeZone, instant = new Date()) {
  return zonedDateTime(timeZone, instant).slice(0, 16);
}

export function resolveBookingMinute(date, time, timeZone) {
  if (!DATE.test(date) || !TIME.test(time)) return { status: "invalid" };
  const local = `${date}T${time}:00`;
  const asUtc = new Date(`${local}Z`);
  const localTimestamp = asUtc.getTime();
  if (!Number.isFinite(localTimestamp) || asUtc.toISOString().slice(0, 19) !== local) {
    return { status: "invalid" };
  }

  const offset = fixedOffsetMinutes(timeZone);
  if (offset !== null) return { status: "valid", instant: new Date(localTimestamp - offset * MINUTE_MS) };

  // Sample both sides of a possible daylight-saving transition, then require each
  // candidate to match the local clock exactly. A gap matches zero and a fold two.
  const matches = new Set();
  for (const sample of [localTimestamp - DAY_MS, localTimestamp, localTimestamp + DAY_MS]) {
    const clock = zonedDateTime(timeZone, new Date(sample));
    if (!clock) return { status: "invalid" };
    const candidate = localTimestamp - (Date.parse(`${clock}Z`) - sample);
    if (zonedDateTime(timeZone, new Date(candidate)) === local) matches.add(candidate);
  }

  if (matches.size === 0) return { status: "invalid" };
  if (matches.size > 1) return { status: "ambiguous" };
  return { status: "valid", instant: new Date(matches.values().next().value) };
}

export function bookingTimeZoneLabel(timeZone, instant = new Date()) {
  if (!timeZone) return "the listing's time zone";
  const offset = fixedOffsetMinutes(timeZone);
  if (offset !== null) return offset === 0 ? "UTC" : `UTC${timeZone}`;

  const location = timeZone.replaceAll("_", " ");
  try {
    const abbreviation = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
      .formatToParts(instant)
      .find(({ type }) => type === "timeZoneName")?.value;
    return abbreviation && abbreviation !== location ? `${location} (${abbreviation})` : location;
  } catch {
    return location;
  }
}
