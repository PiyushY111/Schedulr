import { Hourglass } from 'lucide-react';

import type { WaitlistTargetInput } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

import { formatSlotTime } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';

interface WaitlistTimesProps {
  date: string;
  /** The day's full times (taken, or full sessions). */
  full: readonly { start: string; end: string }[];
  /** The day has no free time left: the whole day can be waited for. */
  dayFull: boolean;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  onJoin: (target: WaitlistTargetInput) => void;
}

/**
 * Phase 13 M6: the chosen day's full times, each with "Join waitlist"; for a fully booked day,
 * waiting for any time that day. Whoever waits first is offered a freed time first.
 */
export function WaitlistTimes({
  date,
  full,
  dayFull,
  zone,
  hour12,
  locale,
  onJoin,
}: WaitlistTimesProps) {
  if (full.length === 0) return null;
  return (
    <section aria-labelledby="waitlist-heading" className="mt-6 space-y-3 rounded-xl border p-4">
      <h3 id="waitlist-heading" className="flex items-center gap-2 text-sm font-semibold">
        <Hourglass className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {dayFull ? 'This day is fully booked' : 'Full times'}
      </h3>
      <p className="text-sm text-muted-foreground">
        Join a waitlist: if a time frees up, the first person waiting gets 30 minutes to claim it.
      </p>
      {dayFull && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => {
            onJoin({ type: 'DAY', date });
          }}
        >
          Wait for any time this day
        </Button>
      )}
      <ul className="space-y-2">
        {full.map((slot) => {
          const time = formatSlotTime(slot.start, zone, hour12, locale);
          return (
            <li key={slot.start} className="flex items-center justify-between gap-2 text-sm">
              <span>{time}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Join the waitlist for ${time}`}
                onClick={() => {
                  onJoin({ type: 'SLOT', startUtc: slot.start });
                }}
              >
                Join waitlist
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
