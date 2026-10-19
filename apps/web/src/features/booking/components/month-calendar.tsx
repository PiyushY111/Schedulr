import { ChevronLeft, ChevronRight } from 'lucide-react';
import * as React from 'react';

import { addDays } from '@scheduler/shared';
import { Button, cn } from '@scheduler/ui';

import { fromIsoUtc } from '../../../lib/time.ts';
import {
  longDate,
  monthGrid,
  monthOf,
  monthTitle,
  shiftMonth,
} from '../../availability/lib/calendar.ts';

const DAYS_PER_WEEK = 7;
const MONTHS_PER_YEAR = 12;

interface MonthCalendarProps {
  month: string;
  /** Months before this one cannot be shown (the current month in the invitee's zone). */
  minMonth: string;
  weekStart: 'MONDAY' | 'SUNDAY';
  locale: string;
  selected: string | undefined;
  /** Slot count per date; `undefined` while the month loads. */
  counts: ReadonlyMap<string, number> | undefined;
  /** Phase 13 M6: fully booked dates that can still be picked (to join their waitlist). */
  waitlistDates?: ReadonlySet<string> | undefined;
  onSelect: (date: string) => void;
  onMonthChange: (month: string) => void;
  /** Hover/focus on "next month": warm its slots. */
  onPrefetchNext: () => void;
}

/** Same day of the month `delta` months away, clamped to that month's last day. */
function shiftDateByMonths(date: string, delta: number): string {
  const month = shiftMonth(monthOf(date), delta);
  const day = Number(date.slice(8, 10));
  let candidate = `${month}-01`;
  for (let d = 2; d <= day; d += 1) {
    const next = addDays(candidate, 1);
    if (monthOf(next) !== month) break;
    candidate = next;
  }
  return candidate;
}

/** Offset (0–6) of `date` within its row, for Home/End. */
const columnOf = (week: readonly (string | null)[], date: string) => week.indexOf(date);

function weekdayNames(weekStart: MonthCalendarProps['weekStart'], locale: string) {
  // 2026-10-04 is a Sunday; formatted in UTC so the name cannot shift.
  const first = weekStart === 'SUNDAY' ? '2026-10-04' : '2026-10-05';
  const long = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
  const short = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  return Array.from({ length: DAYS_PER_WEEK }, (_, index) => {
    const instant = fromIsoUtc(`${addDays(first, index)}T00:00:00Z`);
    return { long: long.format(instant), short: short.format(instant) };
  });
}

function dayLabel(date: string, locale: string, count: number | undefined, waitlist = false) {
  const base = longDate(date, locale);
  if (count === undefined) return base;
  if (count === 0 && waitlist) return `${base}, fully booked, waitlist open`;
  if (count === 0) return `${base}, no times available`;
  return `${base}, ${String(count)} ${count === 1 ? 'time' : 'times'} available`;
}

/**
 * The month as a WAI-ARIA grid: one tab stop (roving tabIndex), arrows move by day/week,
 * Home/End to the week's ends, PageUp/PageDown by month (Shift: by year), Enter/Space select.
 * Days without times stay focusable (`aria-disabled`) so arrows can pass over them.
 */
export function MonthCalendar({
  month,
  minMonth,
  weekStart,
  locale,
  selected,
  counts,
  waitlistDates,
  onSelect,
  onMonthChange,
  onPrefetchNext,
}: MonthCalendarProps) {
  const headingId = React.useId();
  const gridRef = React.useRef<HTMLDivElement>(null);
  const moveFocus = React.useRef(false);
  const [focusDate, setFocusDate] = React.useState<string>();
  const weeks = React.useMemo(() => monthGrid(month, weekStart), [month, weekStart]);
  const names = React.useMemo(() => weekdayNames(weekStart, locale), [weekStart, locale]);

  const firstAvailable = weeks.flat().find((date) => date !== null && (counts?.get(date) ?? 0) > 0);
  const active =
    focusDate !== undefined && monthOf(focusDate) === month
      ? focusDate
      : selected !== undefined && monthOf(selected) === month
        ? selected
        : (firstAvailable ?? `${month}-01`);

  // A move into another month lands once the parent shows that month (the URL updates first).
  React.useEffect(() => {
    if (!moveFocus.current || focusDate === undefined || monthOf(focusDate) !== month) return;
    moveFocus.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${focusDate}"]`)?.focus();
  }, [focusDate, month]);

  const go = (target: string) => {
    if (monthOf(target) < minMonth) return;
    moveFocus.current = true;
    setFocusDate(target);
    if (monthOf(target) !== month) onMonthChange(monthOf(target));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const week = weeks.find((row) => row.includes(active)) ?? [];
    const column = columnOf(week, active);
    const moves: Record<string, () => string> = {
      ArrowLeft: () => addDays(active, -1),
      ArrowRight: () => addDays(active, 1),
      ArrowUp: () => addDays(active, -DAYS_PER_WEEK),
      ArrowDown: () => addDays(active, DAYS_PER_WEEK),
      Home: () => addDays(active, -column),
      End: () => addDays(active, DAYS_PER_WEEK - 1 - column),
      PageUp: () => shiftDateByMonths(active, event.shiftKey ? -MONTHS_PER_YEAR : -1),
      PageDown: () => shiftDateByMonths(active, event.shiftKey ? MONTHS_PER_YEAR : 1),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    go(move());
  };

  const title = monthTitle(month, locale);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id={headingId} aria-live="polite" className="text-base font-bold">
          {title}
        </h2>
        <div className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Previous month"
            disabled={month <= minMonth}
            onClick={() => {
              onMonthChange(shiftMonth(month, -1));
            }}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Next month"
            onMouseEnter={onPrefetchNext}
            onFocus={onPrefetchNext}
            onClick={() => {
              onMonthChange(shiftMonth(month, 1));
            }}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div
        ref={gridRef}
        role="grid"
        tabIndex={-1}
        aria-labelledby={headingId}
        onKeyDown={onKeyDown}
        className="space-y-1"
      >
        <div role="row" className="grid grid-cols-7 gap-1">
          {names.map((name) => (
            <div
              key={name.long}
              role="columnheader"
              aria-label={name.long}
              className="py-1 text-center text-xs font-medium text-muted-foreground"
            >
              {name.short}
            </div>
          ))}
        </div>
        {weeks.map((week, row) => (
          <div key={week.find(Boolean) ?? row} role="row" className="grid grid-cols-7 gap-1">
            {week.map((date, column) => {
              if (date === null) {
                return <div key={`pad-${String(column)}`} role="gridcell" />;
              }
              const count = counts?.get(date) ?? (counts ? 0 : undefined);
              const waitlist = waitlistDates?.has(date) === true;
              const available = (count ?? 0) > 0 || waitlist;
              const isSelected = date === selected;
              return (
                <div key={date} role="gridcell" aria-selected={isSelected}>
                  <button
                    type="button"
                    data-date={date}
                    tabIndex={date === active ? 0 : -1}
                    aria-label={dayLabel(date, locale, count, waitlist)}
                    aria-pressed={isSelected}
                    aria-disabled={available ? undefined : true}
                    className={cn(
                      'flex aspect-square w-full items-center justify-center rounded-full text-sm',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      available && !waitlist
                        ? 'bg-primary/10 font-semibold text-primary hover:bg-primary/20'
                        : !available && 'cursor-default text-muted-foreground',
                      waitlist &&
                        (count ?? 0) === 0 &&
                        'text-foreground underline decoration-dotted underline-offset-4 hover:bg-muted',
                      isSelected && 'bg-primary text-primary-foreground hover:bg-primary',
                    )}
                    onClick={() => {
                      setFocusDate(date);
                      if (available) onSelect(date);
                    }}
                  >
                    {Number(date.slice(8, 10))}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
