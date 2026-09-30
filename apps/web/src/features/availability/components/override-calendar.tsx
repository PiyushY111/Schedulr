import { ChevronLeft, ChevronRight } from 'lucide-react';
import * as React from 'react';

import { addDays } from '@scheduler/shared';
import { Button, cn } from '@scheduler/ui';

import { longDate, monthGrid, monthOf, monthTitle, shiftMonth } from '../lib/calendar.ts';
import { orderedWeekdays, weekdayName } from '../lib/rules-form.ts';

interface OverrideCalendarProps {
  /** Today in the schedule's zone; earlier dates cannot be chosen. */
  today: string;
  selected: ReadonlySet<string>;
  overridden: ReadonlySet<string>;
  weekStart: 'MONDAY' | 'SUNDAY';
  locale: string;
  onToggle: (date: string, extend: boolean) => void;
}

const KEY_STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowLeft: -1,
  ArrowDown: 7,
  ArrowUp: -7,
};

/**
 * A month grid for picking override dates. One date is in the tab order (roving focus);
 * arrows move, Space/Enter toggles, Shift-click selects a run of dates.
 */
export function OverrideCalendar({
  today,
  selected,
  overridden,
  weekStart,
  locale,
  onToggle,
}: OverrideCalendarProps) {
  const [month, setMonth] = React.useState(() => monthOf(today));
  const [focused, setFocused] = React.useState(today);
  const moved = React.useRef(false);
  const buttons = React.useRef(new Map<string, HTMLButtonElement>());

  React.useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    buttons.current.get(focused)?.focus();
  }, [focused, month]);

  const move = (date: string) => {
    const next = date < today ? today : date;
    moved.current = true;
    setFocused(next);
    setMonth(monthOf(next));
  };

  const canGoBack = month > monthOf(today);
  const rows = monthGrid(month, weekStart);
  const tabStop = rows.flat().includes(focused)
    ? focused
    : (rows.flat().find((date) => date !== null && date >= today) ?? null);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Previous month"
          disabled={!canGoBack}
          onClick={() => {
            setMonth(shiftMonth(month, -1));
          }}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <p className="text-sm font-semibold" aria-live="polite">
          {monthTitle(month, locale)}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Next month"
          onClick={() => {
            setMonth(shiftMonth(month, 1));
          }}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <table
        role="grid"
        aria-label={monthTitle(month, locale)}
        className="w-full table-fixed border-collapse text-center text-sm"
      >
        <thead>
          <tr>
            {orderedWeekdays(weekStart).map((weekday) => (
              <th
                key={weekday}
                scope="col"
                className="pb-1 text-xs font-medium text-muted-foreground"
              >
                <abbr title={weekdayName(weekday, locale)} className="no-underline">
                  {weekdayName(weekday, locale, 'short')}
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((date, cell) => (
                <td key={date ?? `empty-${String(cell)}`} className="p-0.5">
                  {date !== null && (
                    <button
                      type="button"
                      ref={(element) => {
                        if (element) buttons.current.set(date, element);
                        else buttons.current.delete(date);
                      }}
                      data-date={date}
                      disabled={date < today}
                      aria-pressed={selected.has(date)}
                      aria-label={`${longDate(date, locale)}${overridden.has(date) ? ', has override' : ''}`}
                      tabIndex={date === tabStop ? 0 : -1}
                      className={cn(
                        'relative mx-auto flex h-10 w-10 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40',
                        selected.has(date)
                          ? 'bg-primary text-primary-foreground'
                          : 'hover:bg-accent',
                        date === today && !selected.has(date) && 'font-semibold underline',
                      )}
                      onClick={(event) => {
                        setFocused(date);
                        onToggle(date, event.shiftKey);
                      }}
                      onKeyDown={(event) => {
                        const step = KEY_STEPS[event.key];
                        if (step === undefined) return;
                        event.preventDefault();
                        move(addDays(date, step));
                      }}
                    >
                      {Number(date.slice(8))}
                      {overridden.has(date) && (
                        <span
                          className="absolute bottom-1 h-1 w-1 rounded-full bg-current"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
