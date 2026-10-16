import * as React from 'react';

import type { CalendarItem } from '@scheduler/shared';
import { Button, cn, Popover, PopoverContent, PopoverTrigger } from '@scheduler/ui';

import { addDays, fromIsoUtc, startOfLocalDay, weekdayOf } from '../../../lib/time.ts';
import type { LocalDate } from '../../../lib/time.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { weekdayName } from '../../availability/lib/rules-form.ts';
import { isAllDay } from '../lib/labels.ts';
import type { DisplayFormat } from '../lib/labels.ts';

import { EventChip } from './event-chip.tsx';

/** Chips shown in a day cell before "+N more". */
export const MAX_CHIPS = 3;
const DAYS_PER_WEEK = 7;

interface MonthGridProps {
  dates: readonly LocalDate[];
  /** The month on show (`YYYY-MM`): other months' days are dimmed. */
  month: string;
  today: string;
  items: readonly CalendarItem[];
  format: DisplayFormat;
  onOpenItem: (item: CalendarItem, anchor: HTMLElement) => void;
  onOpenDay: (date: string) => void;
}

/** Items of one local date: all-day first, then by start. */
function itemsOn(date: LocalDate, items: readonly CalendarItem[], format: DisplayFormat) {
  const start = startOfLocalDay(date, format.zone);
  const end = startOfLocalDay(addDays(date, 1), format.zone);
  const touching = items.filter((item) => {
    if (item.kind === 'holiday') return item.date === date;
    if (item.kind === 'vacation') return item.startDate <= date && date <= item.endDate;
    return fromIsoUtc(item.startUtc) < end && fromIsoUtc(item.endUtc) > start;
  });
  const startOf = (item: CalendarItem) => ('startUtc' in item ? fromIsoUtc(item.startUtc) : start);
  return touching.sort(
    (a, b) => Number(isAllDay(b)) - Number(isAllDay(a)) || startOf(a) - startOf(b),
  );
}

function DayCell({
  date,
  inMonth,
  isToday,
  items,
  format,
  onOpenItem,
  onOpenDay,
}: {
  date: LocalDate;
  inMonth: boolean;
  isToday: boolean;
  items: CalendarItem[];
  format: DisplayFormat;
  onOpenItem: MonthGridProps['onOpenItem'];
  onOpenDay: MonthGridProps['onOpenDay'];
}) {
  const shown = items.slice(0, MAX_CHIPS);
  const hidden = items.length - shown.length;
  const dayLabel = longDate(date, format.locale);
  return (
    <div
      role="gridcell"
      aria-label={`${dayLabel}${items.length > 0 ? `, ${String(items.length)} items` : ''}`}
      className={cn('min-h-28 space-y-1 border-l border-t p-1.5', !inMonth && 'bg-muted/50')}
    >
      <button
        type="button"
        aria-label={`Open ${dayLabel}`}
        className={cn(
          'flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          isToday ? 'bg-primary text-primary-foreground' : 'hover:bg-secondary',
          !inMonth && !isToday && 'text-muted-foreground',
        )}
        onClick={() => {
          onOpenDay(date);
        }}
      >
        {Number(date.slice(8, 10))}
      </button>
      {shown.map((item, index) => (
        <EventChip
          key={'id' in item ? item.id : `${item.kind}-${String(index)}`}
          item={item}
          format={format}
          compact
          onOpen={onOpenItem}
        />
      ))}
      {hidden > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-full justify-start px-1.5 text-xs"
              aria-label={`${String(hidden)} more on ${dayLabel}`}
            >
              +{hidden} more
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 space-y-1" aria-label={`Everything on ${dayLabel}`}>
            <p className="pb-1 text-sm font-medium">{dayLabel}</p>
            {items.map((item, index) => (
              <EventChip
                key={'id' in item ? item.id : `${item.kind}-${String(index)}`}
                item={item}
                format={format}
                onOpen={onOpenItem}
              />
            ))}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

/** The month as weeks of day cells, up to three chips each and "+N more" for the rest. */
export function MonthGrid({
  dates,
  month,
  today,
  items,
  format,
  onOpenItem,
  onOpenDay,
}: MonthGridProps) {
  const byDate = React.useMemo(
    () => new Map(dates.map((date) => [date, itemsOn(date, items, format)])),
    [dates, items, format],
  );
  const weeks = Array.from({ length: Math.ceil(dates.length / DAYS_PER_WEEK) }, (_, index) =>
    dates.slice(index * DAYS_PER_WEEK, index * DAYS_PER_WEEK + DAYS_PER_WEEK),
  );
  const firstWeek = weeks[0] ?? [];
  return (
    <div
      role="grid"
      aria-label={`Month of ${longDate(`${month}-01`, format.locale)}`}
      className="overflow-hidden rounded-xl border-b border-r bg-card"
    >
      <div role="row" className="grid grid-cols-7">
        {firstWeek.map((date) => (
          <div
            key={date}
            role="columnheader"
            className="border-l border-t px-2 py-2 text-center text-xs font-semibold text-muted-foreground"
          >
            {weekdayName(weekdayOf(date), format.locale, 'short')}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]} role="row" className="grid grid-cols-7">
          {week.map((date) => (
            <DayCell
              key={date}
              date={date}
              inMonth={date.startsWith(month)}
              isToday={date === today}
              items={byDate.get(date) ?? []}
              format={format}
              onOpenItem={onOpenItem}
              onOpenDay={onOpenDay}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
