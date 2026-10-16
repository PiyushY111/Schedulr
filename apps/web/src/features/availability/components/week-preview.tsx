import { MINUTES_PER_DAY } from '@scheduler/shared';

import { timeLabel, weekdayName } from '../lib/rules-form.ts';
import type { TimeFormat, WeekForm } from '../lib/rules-form.ts';

interface WeekPreviewProps {
  form: WeekForm;
  weekdays: readonly number[];
  format: TimeFormat;
  locale: string;
}

const HOUR_MARKS = [0, 6, 12, 18, 24];

/**
 * Seven columns of the day's hours. Screen readers get one summary sentence on the picture plus a
 * hidden list they can step through day by day.
 */
export function WeekPreview({ form, weekdays, format, locale }: WeekPreviewProps) {
  const lines = weekdays.map((weekday) => {
    const day = form[weekday];
    const ranges = day?.enabled ? day.ranges : [];
    const text =
      ranges.length === 0
        ? 'unavailable'
        : ranges
            .map(
              (range) =>
                `${timeLabel(range.startMinute, format)}–${timeLabel(range.endMinute, format)}`,
            )
            .join(', ');
    return {
      weekday,
      ranges,
      summary: `${weekdayName(weekday, locale, 'short')} ${text}`,
      spoken: `${weekdayName(weekday, locale, 'long')}: ${text}`,
    };
  });
  return (
    <div>
      <div
        role="img"
        aria-label={`Week preview: ${lines.map((line) => line.summary).join('; ')}`}
        className="flex gap-1.5"
      >
        <div
          className="relative h-40 w-6 shrink-0 text-xs tabular-nums text-muted-foreground"
          aria-hidden="true"
        >
          {HOUR_MARKS.map((hour) => (
            <span
              key={hour}
              className="absolute -translate-y-1/2"
              style={{ top: `${String((hour / 24) * 100)}%` }}
            >
              {String(hour).padStart(2, '0')}
            </span>
          ))}
        </div>
        {lines.map((line) => (
          <div
            key={line.weekday}
            className="flex min-w-0 flex-1 flex-col items-center gap-1.5"
            aria-hidden="true"
          >
            <div className="relative h-40 w-full overflow-hidden rounded-md bg-muted">
              {line.ranges.map((range) => (
                <div
                  key={`${String(range.startMinute)}-${String(range.endMinute)}`}
                  className="absolute inset-x-0.5 rounded-sm bg-primary"
                  style={{
                    top: `${String((range.startMinute / MINUTES_PER_DAY) * 100)}%`,
                    height: `${String(((range.endMinute - range.startMinute) / MINUTES_PER_DAY) * 100)}%`,
                  }}
                />
              ))}
            </div>
            <span className="text-xs font-semibold text-muted-foreground">
              {weekdayName(line.weekday, locale, 'short')}
            </span>
          </div>
        ))}
      </div>
      <ul className="sr-only" aria-label="Hours by day">
        {lines.map((line) => (
          <li key={line.weekday}>{line.spoken}</li>
        ))}
      </ul>
    </div>
  );
}
