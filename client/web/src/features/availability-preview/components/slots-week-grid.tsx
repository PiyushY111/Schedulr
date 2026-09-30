import * as React from 'react';

import type { SlotsResponse } from '@scheduler/shared';
import { cn, Skeleton } from '@scheduler/ui';

import { formatDayHeading, formatSlotTime } from '../../../lib/time.ts';
import type { IanaZone, LocalDate } from '../../../lib/time.ts';

interface SlotsWeekGridProps {
  /** The seven dates of the week, in `zone`. */
  dates: readonly LocalDate[];
  days: SlotsResponse['days'] | undefined;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  loading: boolean;
}

/**
 * Seven day columns of slot chips. Below 768 px one day shows at a time, picked from a row of day
 * buttons; every column stays in the DOM so the week reads the same to assistive tech.
 */
export function SlotsWeekGrid({ dates, days, zone, hour12, locale, loading }: SlotsWeekGridProps) {
  const [shown, setShown] = React.useState(0);
  const byDate = new Map((days ?? []).map((day) => [day.date, day.slots]));
  const headings = dates.map((date) => formatDayHeading(date, locale));

  return (
    <div className="space-y-3">
      <div role="group" aria-label="Day" className="flex gap-1 overflow-x-auto md:hidden">
        {headings.map((heading, index) => (
          <button
            key={heading}
            type="button"
            aria-pressed={index === shown}
            className={cn(
              'shrink-0 rounded-md px-3 py-2 text-sm',
              index === shown ? 'bg-primary text-primary-foreground' : 'bg-muted',
            )}
            onClick={() => {
              setShown(index);
            }}
          >
            {heading}
          </button>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-7">
        {dates.map((date, index) => {
          const slots = byDate.get(date) ?? [];
          const heading = headings[index] ?? date;
          return (
            <section
              key={date}
              aria-labelledby={`day-${date}`}
              className={cn('space-y-2', index === shown ? 'block' : 'hidden', 'md:block')}
            >
              <h2 id={`day-${date}`} className="text-sm font-semibold">
                {heading}
              </h2>
              {loading ? (
                <Skeleton className="h-24 w-full" />
              ) : (
                <ul aria-label={heading} className="flex flex-wrap gap-1.5 md:flex-col">
                  {slots.length === 0 ? (
                    <li className="text-xs text-muted-foreground">No availability</li>
                  ) : (
                    slots.map((slot) => (
                      <li
                        key={slot.start}
                        className="rounded-md border px-2 py-1 text-center text-sm tabular-nums"
                      >
                        {formatSlotTime(slot.start, zone, hour12)}
                      </li>
                    ))
                  )}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
