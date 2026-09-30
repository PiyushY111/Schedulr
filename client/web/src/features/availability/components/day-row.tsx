import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@scheduler/ui';

import { nextRange } from '../lib/rules-form.ts';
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

  return (
    <div
      role="group"
      aria-label={dayName}
      className="flex flex-col gap-3 border-b py-4 last:border-b-0 sm:flex-row sm:items-start"
    >
      <label
        htmlFor={checkboxId}
        className="flex w-36 shrink-0 items-center gap-2 pt-2 text-sm font-medium"
      >
        <input
          id={checkboxId}
          type="checkbox"
          className="h-4 w-4"
          checked={day.enabled}
          onChange={(event) => {
            const enabled = event.target.checked;
            onChange({
              enabled,
              ranges:
                enabled && day.ranges.length === 0
                  ? [nextRange([]) ?? { startMinute: 540, endMinute: 1020 }]
                  : day.ranges,
            });
          }}
        />
        {dayName}
      </label>
      <div className="flex flex-1 flex-col gap-2">
        {!day.enabled ? (
          <p className="pt-2 text-sm text-muted-foreground">Unavailable</p>
        ) : (
          day.ranges.map((range, index) => {
            const n = String(index + 1);
            const issue = issues[index];
            const errorId = `${checkboxId}-range-${n}-error`;
            return (
              <div key={index} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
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
                  <span aria-hidden="true">–</span>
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
                  <p id={errorId} className="text-sm text-destructive">
                    {issue}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>
      <div className="flex gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Add hours to ${dayName}`}
          disabled={day.enabled && next === null}
          onClick={() => {
            if (!day.enabled) {
              onChange({
                enabled: true,
                ranges:
                  day.ranges.length > 0
                    ? day.ranges
                    : [nextRange([]) ?? { startMinute: 540, endMinute: 1020 }],
              });
              return;
            }
            if (next !== null) onChange({ ...day, ranges: [...day.ranges, next] });
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </Button>
        <CopyToDaysMenu weekday={weekday} dayName={dayName} nameOf={nameOf} onCopy={onCopy} />
      </div>
    </div>
  );
}
