import { Repeat } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { BookingDetail } from '@scheduler/shared';

import type { IanaZone } from '../../../lib/time.ts';
import { FREQUENCY_LABELS } from '../../booking/lib/series.ts';
import { describeWhen } from '../../booking/lib/when.ts';
import { STATUS_LABELS } from '../lib.ts';

interface SeriesDatesProps {
  booking: BookingDetail;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
}

/** Phase 13 M5: the booking's series — every date, each linking to its own booking. */
export function SeriesDates({ booking, zone, hour12, locale }: SeriesDatesProps) {
  const { series } = booking;
  if (series === null) return null;
  return (
    <section aria-labelledby="booking-series" className="space-y-2">
      <h3
        id="booking-series"
        className="flex items-center gap-2 text-base font-bold tracking-tight"
      >
        <Repeat className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {FREQUENCY_LABELS[series.freq]}, {series.count} meetings
      </h3>
      <ol className="space-y-1 text-sm">
        {series.occurrences.map((date) => {
          const at = describeWhen(date.startUtc, date.endUtc, zone, hour12, locale);
          const current = date.uid === booking.uid;
          return (
            <li key={date.index} aria-current={current ? 'true' : undefined}>
              {current ? (
                <span className="font-medium">
                  {at.day}, {at.time}
                </span>
              ) : (
                <Link
                  to={`?booking=${encodeURIComponent(date.uid)}`}
                  className="underline-offset-4 hover:underline"
                >
                  {at.day}, {at.time}
                </Link>
              )}{' '}
              <span className="text-muted-foreground">
                ({date.moved ? 'Moved · ' : ''}
                {STATUS_LABELS[date.status]})
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
