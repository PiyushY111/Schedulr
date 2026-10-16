import { cn } from '@scheduler/ui';

import { weekdayName } from '../../availability/lib/rules-form.ts';

interface WeekdayPickerProps {
  legend: string;
  /** ISO weekdays (1 = Monday … 7 = Sunday). */
  value: readonly number[];
  onChange: (weekdays: number[]) => void;
  /** Display order (the owner's week start). */
  order: readonly number[];
  locale: string;
  error?: string | undefined;
  id: string;
}

/** A checkbox per weekday, in the owner's week order; the value stays sorted Monday-first. */
export function WeekdayPicker({
  legend,
  value,
  onChange,
  order,
  locale,
  error,
  id,
}: WeekdayPickerProps) {
  const errorId = `${id}-error`;
  return (
    <fieldset aria-describedby={error ? errorId : undefined} className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {order.map((weekday) => {
          const checked = value.includes(weekday);
          return (
            <label
              key={weekday}
              className={cn(
                'flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm focus-within:ring-2 focus-within:ring-ring',
                checked && 'border-primary bg-primary/10',
              )}
            >
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={checked}
                aria-label={weekdayName(weekday, locale)}
                onChange={(event) => {
                  const next = event.target.checked
                    ? [...value, weekday]
                    : value.filter((day) => day !== weekday);
                  onChange([...new Set(next)].sort((a, b) => a - b));
                }}
              />
              <span aria-hidden="true">{weekdayName(weekday, locale, 'short')}</span>
            </label>
          );
        })}
      </div>
      {error && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
