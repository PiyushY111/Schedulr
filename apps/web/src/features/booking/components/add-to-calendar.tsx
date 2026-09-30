import { CalendarPlus, Download } from 'lucide-react';

import type { BookingConfirmation } from '@scheduler/shared';

import { googleCalendarUrl, outlookCalendarUrl, safeHttpUrl } from '../lib/calendar-links.ts';

const linkClass =
  'inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function AddToCalendar({ booking }: { booking: BookingConfirmation }) {
  const ics = safeHttpUrl(booking.icsUrl);
  return (
    <div role="group" aria-label="Add to calendar" className="flex flex-wrap gap-2">
      {ics && (
        <a href={ics} download className={linkClass}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download .ics
        </a>
      )}
      <a
        href={googleCalendarUrl(booking)}
        target="_blank"
        rel="noopener noreferrer"
        className={linkClass}
      >
        <CalendarPlus className="h-4 w-4" aria-hidden="true" />
        Google Calendar
      </a>
      <a
        href={outlookCalendarUrl(booking)}
        target="_blank"
        rel="noopener noreferrer"
        className={linkClass}
      >
        <CalendarPlus className="h-4 w-4" aria-hidden="true" />
        Outlook
      </a>
    </div>
  );
}
