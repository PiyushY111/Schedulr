import { Plus, Trash2 } from 'lucide-react';

import { Button, cn } from '@scheduler/ui';

import { DEFAULT_RANGE, durationText, nextRange, rangeMinutes } from '../lib/rules-form.ts';
import type { DayForm, Range, TimeFormat } from '../lib/rules-form.ts';

import { CopyToDaysMenu } from './copy-to-days-menu.tsx';
import { TimeSelect } from './time-select.tsx';

interface DayRowProps {
  weekday: number;
  dayName: string;
  day: DayForm;
  format: TimeFormat;
  /** Messages keyed by range index. */
  issues: Record<number, string>;
  nameOf: (weekday: number) => string;
  onChange: (day: DayForm) => void;
  onCopy: (targets: number[]) => void;
}

/**
 * A native checkbox drawn as a switch: it keeps the checkbox role and the day's name as its
 * label, with a larger, clearer target.
 */
const toggleClass =
  'relative h-6 w-10 shrink-0 cursor-pointer appearance-none rounded-full bg-input/60 transition-colors motion-reduce:transition-none ' +
  'before:absolute before:left-0.5 before:top-0.5 before:h-5 before:w-5 before:rounded-full before:bg-card before:shadow-sm before:transition-transform motion-reduce:before:transition-none ' +
  'checked:bg-primary checked:before:translate-x-4 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card';

export function DayRow({
  weekday,
  dayName,
  day,
  format,
  issues,
  nameOf,
  onChange,
  onCopy,
}: DayRowProps) {
  const setRange = (index: number, range: Range) => {
    onChange({ ...day, ranges: day.ranges.map((current, i) => (i === index ? range : current)) });
  };
  const next = nextRange(day.ranges);
  const checkboxId = `day-${String(weekday)}`;

  const addHours = () => {
    if (!day.enabled) {
      onChange({
        enabled: true,
        ranges: day.ranges.length > 0 ? day.ranges : [nextRange([]) ?? DEFAULT_RANGE],
      });
      return;
    }
    if (next !== null) onChange({ ...day, ranges: [...day.ranges, next] });
  };

  return (
    <div
      role="group"
      aria-label={dayName}
      className={cn(
        // Phone: name and actions on one line, the ranges under them. Wider: three columns.
        'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-3 px-5 py-4 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:gap-x-4 sm:px-6',
        !day.enabled && 'bg-muted/40',
      )}
    >
      <label
        htmlFor={checkboxId}
        className="order-1 flex min-h-10 cursor-pointer items-center gap-3 text-sm font-bold"
      >
        <input
          id={checkboxId}
          type="checkbox"
          className={toggleClass}
          checked={day.enabled}
          onChange={(event) => {
            const enabled = event.target.checked;
            onChange({
              enabled,
              ranges:
                enabled && day.ranges.length === 0 ? [nextRange([]) ?? DEFAULT_RANGE] : day.ranges,
            });
          }}
        />
        <span className={cn(!day.enabled && 'text-muted-foreground')}>{dayName}</span>
      </label>

      <div
        className={cn(
          'order-3 col-span-2 flex-col gap-2 sm:order-2 sm:col-span-1 sm:flex',
          day.enabled ? 'flex' : 'hidden',
        )}
      >
        {!day.enabled ? (
          <p className="flex min-h-10 items-center text-sm text-muted-foreground">Unavailable</p>
        ) : (
          day.ranges.map((range, index) => {
            const n = String(index + 1);
            const issue = issues[index];
            const errorId = `${checkboxId}-range-${n}-error`;
            return (
              <div key={index} className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap sm:gap-2">
                  <TimeSelect
                    label={`${dayName} range ${n} start`}
                    value={range.startMinute}
                    format={format}
                    invalid={issue !== undefined}
                    describedBy={issue ? errorId : undefined}
                    onChange={(startMinute) => {
                      setRange(index, { ...range, startMinute });
                    }}
                  />
                  <span aria-hidden="true" className="text-sm text-muted-foreground">
                    to
                  </span>
                  <TimeSelect
                    label={`${dayName} range ${n} end`}
                    value={range.endMinute}
                    format={format}
                    invalid={issue !== undefined}
                    describedBy={issue ? errorId : undefined}
                    onChange={(endMinute) => {
                      setRange(index, { ...range, endMinute });
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={`Remove ${dayName} range ${n}`}
                    onClick={() => {
                      const ranges = day.ranges.filter((_range, i) => i !== index);
                      onChange({ enabled: ranges.length > 0, ranges });
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
                {issue && (
                  <p id={errorId} className="text-sm font-medium text-destructive">
                    {issue}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="order-2 flex min-h-10 items-center gap-1 sm:order-3">
        {!day.enabled && (
          <span aria-hidden="true" className="mr-2 text-sm text-muted-foreground sm:hidden">
            Unavailable
          </span>
        )}
        {day.enabled && day.ranges.length > 0 && (
          <span className="mr-2 text-sm font-semibold tabular-nums text-muted-foreground">
            {durationText(rangeMinutes(day.ranges))}
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Add hours to ${dayName}`}
          disabled={day.enabled && next === null}
          onClick={addHours}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </Button>
        <CopyToDaysMenu weekday={weekday} dayName={dayName} nameOf={nameOf} onCopy={onCopy} />
      </div>
    </div>
  );
}
