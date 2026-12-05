import Button from "../ui/Button";

const calendarLinkClassName = "max-w-full whitespace-normal! text-center";
import { bookingCalendarDownload, bookingCalendarLinks } from "../../lib/bookingCalendar";

export default function BookingCalendarActions({ booking, managementUrl, className = "" }) {
  const download = bookingCalendarDownload(booking, managementUrl);
  const links = bookingCalendarLinks(booking, managementUrl);
  if (!download || !links) return null;

  return (
    <details className={`min-w-0 max-w-full text-left ${className}`}>
      <summary className="w-fit max-w-full cursor-pointer rounded-md border border-primary-200 bg-primary-50 px-3.5 py-2 text-sm font-semibold text-primary-800 hover:bg-primary-100">
        Add to calendar
      </summary>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button href={links.google} variant="secondary" size="sm" className={calendarLinkClassName} target="_blank" rel="noreferrer">Google Calendar</Button>
        <Button href={links.outlook} variant="secondary" size="sm" className={calendarLinkClassName} target="_blank" rel="noreferrer">Outlook</Button>
        <Button href={download.href} variant="secondary" size="sm" className={calendarLinkClassName} download={download.filename}>Apple Calendar / Download ICS</Button>
      </div>
    </details>
  );
}
