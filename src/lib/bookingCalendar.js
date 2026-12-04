const DOMINICA_TIME_ZONE = "America/Dominica";
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function escapeCalendarText(value) {
  return String(value || "").replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function compactUtc(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function parseInstant(value) {
  if (!value || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function legacyInstant(booking) {
  if (!DATE_ONLY.test(booking.preferredDate || "")) return null;
  const clock = /^\d{2}:\d{2}$/.test(booking.preferredTime || "") ? booking.preferredTime : "09:00";
  return parseInstant(`${booking.preferredDate}T${clock}:00-04:00`);
}

function calendarTimes(booking) {
  if ((booking.allDay || (booking.checkIn && booking.checkOut)) && DATE_ONLY.test(booking.checkIn || "") && DATE_ONLY.test(booking.checkOut || "")) {
    if (booking.checkOut <= booking.checkIn) return null;
    return { allDay: true, start: booking.checkIn, end: booking.checkOut };
  }

  const start = parseInstant(booking.startUtc) || legacyInstant(booking);
  if (!start) return null;
  const duration = Math.max(15, Number(booking.durationMinutes) || 30);
  const end = parseInstant(booking.endUtc) || new Date(start.getTime() + duration * 60000);
  return end > start ? { allDay: false, start, end } : null;
}

function calendarTitle(booking) {
  return booking.listingTitle || "Connect767 booking";
}

function publicManagementLink(value) {
  if (!value) return "";
  try {
    const url = new URL(value, "https://connect767.com");
    if (url.origin !== "https://connect767.com" || url.hash.includes("token") || url.searchParams.has("token")) return "";
    return url.href;
  } catch {
    return "";
  }
}

function publicDescription(booking, managementLink) {
  return [
    booking.id && `Booking reference #${booking.id}`,
    managementLink && `Manage booking: ${managementLink}`,
  ].filter(Boolean);
}

function calendarLine(line) {
  const encoder = new TextEncoder();
  const parts = [];
  let current = "";
  let currentBytes = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (currentBytes + bytes > 75) {
      parts.push(current);
      current = " ";
      currentBytes = 1;
    }
    current += character;
    currentBytes += bytes;
  }
  parts.push(current);
  return parts.join("\r\n");
}

export function formatBookingSchedule(booking) {
  const times = calendarTimes(booking);
  if (!times) return "";
  const dateStyle = { weekday: "short", month: "short", day: "numeric", year: "numeric" };
  if (times.allDay) {
    const formatter = new Intl.DateTimeFormat(undefined, { ...dateStyle, timeZone: "UTC" });
    return `${formatter.format(new Date(times.start))} to ${formatter.format(new Date(times.end))}`;
  }
  const formatOptions = { ...dateStyle, hour: "numeric", minute: "2-digit", timeZoneName: "short" };
  try {
    return new Intl.DateTimeFormat(undefined, { ...formatOptions, timeZone: booking.timezone || DOMINICA_TIME_ZONE }).format(times.start);
  } catch {
    return new Intl.DateTimeFormat(undefined, { ...formatOptions, timeZone: "UTC" }).format(times.start);
  }
}

export function bookingCalendarDownload(booking, managementUrl) {
  const times = calendarTimes(booking);
  if (!times || !booking.id) return null;
  const managementLink = publicManagementLink(managementUrl);
  const description = [
    ...publicDescription(booking, managementLink),
    booking.notes, booking.meetingInstructions, booking.meetingUrl,
  ].filter(Boolean).join("\n");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Connect767//Booking//EN", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
    `UID:connect767-booking-${escapeCalendarText(booking.id)}@connect767.com`, `DTSTAMP:${compactUtc(new Date())}`,
    times.allDay ? `DTSTART;VALUE=DATE:${times.start.replace(/-/g, "")}` : `DTSTART:${compactUtc(times.start)}`,
    times.allDay ? `DTEND;VALUE=DATE:${times.end.replace(/-/g, "")}` : `DTEND:${compactUtc(times.end)}`,
    `SUMMARY:${escapeCalendarText(calendarTitle(booking))}`,
    description && `DESCRIPTION:${escapeCalendarText(description)}`,
    (booking.location || booking.meetingUrl) && `LOCATION:${escapeCalendarText(booking.location || booking.meetingUrl)}`,
    managementLink && `URL:${managementLink}`, "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).map(calendarLine).join("\r\n") + "\r\n";
  return {
    href: `data:text/calendar;charset=utf-8,${encodeURIComponent(lines)}`,
    filename: `connect767-booking-${booking.id}.ics`,
  };
}

export function bookingCalendarLinks(booking, managementUrl) {
  const times = calendarTimes(booking);
  if (!times) return null;
  const title = calendarTitle(booking);
  const managementLink = publicManagementLink(managementUrl);
  const details = managementLink ? "Manage booking: " + managementLink.split(/[?#]/, 1)[0] : "";
  const googleDates = times.allDay
    ? `${times.start.replace(/-/g, "")}/${times.end.replace(/-/g, "")}`
    : `${compactUtc(times.start)}/${compactUtc(times.end)}`;
  const google = new URLSearchParams({ action: "TEMPLATE", text: title, dates: googleDates, details });
  const outlook = new URLSearchParams({
    path: "/calendar/action/compose", rru: "addevent", subject: title, body: details,
    startdt: times.allDay ? times.start : times.start.toISOString(),
    enddt: times.allDay ? times.end : times.end.toISOString(),
  });
  if (booking.location) {
    google.set("location", booking.location);
    outlook.set("location", booking.location);
  }
  if (times.allDay) outlook.set("allday", "true");
  return {
    google: `https://calendar.google.com/calendar/render?${google}`,
    outlook: `https://outlook.live.com/calendar/0/deeplink/compose?${outlook}`,
  };
}
