import type { BookingListItem } from '@scheduler/shared';

import type { IanaZone } from '../../../lib/time.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { groupByDay } from '../lib.ts';

import { BookingRow } from './booking-row.tsx';

interface BookingsListProps {
  bookings: readonly BookingListItem[];
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  onOpen: (uid: string) => void;
}

/** Rows under one heading per day (in the owner's zone). */
export function BookingsList({ bookings, zone, hour12, locale, onOpen }: BookingsListProps) {
  return (
    <div className="space-y-6">
      {groupByDay(bookings, zone).map((group) => {
        const headingId = `bookings-day-${group.date}`;
        return (
          <section key={group.date} aria-labelledby={headingId} className="space-y-2">
            <h2 id={headingId} className="text-sm font-semibold text-muted-foreground">
              {longDate(group.date, locale)}
            </h2>
            <ul className="space-y-2">
              {group.bookings.map((booking) => (
                <BookingRow
                  key={booking.uid}
                  booking={booking}
                  zone={zone}
                  hour12={hour12}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
