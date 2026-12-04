function escapeCalendarText(value) {
  return String(value || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function compactDate(value, time = "09:00") {
  if (!value) return "";
  const date = new Date(`${value}T${time || "09:00"}`);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function bookingCalendarDownload(booking) {
  const startDate = booking.checkIn || booking.preferredDate;
  const startTime = booking.preferredTime || "09:00";
  const start = compactDate(startDate, startTime);
  if (!start) return null;
  let end = compactDate(booking.checkOut, startTime);
  if (!end) {
    const duration = Math.max(15, Number(booking.durationMinutes) || 30);
    const startMs = new Date(`${startDate}T${startTime}`).getTime();
    end = new Date(startMs + duration * 60000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  }
  const title = escapeCalendarText(booking.listingTitle || "Connect767 booking");
  const description = escapeCalendarText(
    [booking.notes, booking.meetingInstructions, booking.meetingUrl].filter(Boolean).join("\n"),
  );
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Connect767//Booking//EN", "BEGIN:VEVENT",
    `UID:connect767-booking-${booking.id}@connect767.com`, `DTSTAMP:${compactDate(new Date().toISOString().slice(0, 10), new Date().toTimeString().slice(0, 5))}`,
    `DTSTART:${start}`, `DTEND:${end}`, `SUMMARY:${title}`, `DESCRIPTION:${description}`,
    booking.meetingUrl ? `URL:${booking.meetingUrl}` : "", "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  return {
    href: `data:text/calendar;charset=utf-8,${encodeURIComponent(lines)}`,
    filename: `connect767-booking-${booking.id}.ics`,
  };
}
