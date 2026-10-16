import type { BookingDetail } from '@scheduler/shared';

import { formatSlotTime, fromIsoUtc, localDateOf } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { HISTORY_LABELS } from '../lib.ts';

interface BookingHistoryProps {
  history: BookingDetail['history'];
  zone: IanaZone;
  hour12: boolean;
  locale: string;
}

export function BookingHistory({ history, zone, hour12, locale }: BookingHistoryProps) {
  if (history.length === 0) return null;
  return (
    <section aria-labelledby="booking-history" className="space-y-2">
      <h3 id="booking-history" className="text-base font-bold tracking-tight">
        History
      </h3>
      <ol className="space-y-2 border-l pl-4 text-sm">
        {history.map((event, index) => (
          <li key={`${event.type}-${event.at}-${String(index)}`}>
            <span className="font-medium">{HISTORY_LABELS[event.type] ?? event.type}</span>
            <span className="text-muted-foreground">
              {' '}
              by {event.actor} · {longDate(localDateOf(fromIsoUtc(event.at), zone), locale)},{' '}
              {formatSlotTime(event.at, zone, hour12)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
