import { formatMinute, MINUTES_PER_DAY, weeklyRulesSchema } from '@scheduler/shared';
import type { WeeklyRule } from '@scheduler/shared';

export interface Range {
  startMinute: number;
  endMinute: number;
}

export interface DayForm {
  enabled: boolean;
  ranges: Range[];
}

/** ISO weekday (1 = Monday … 7 = Sunday) → that day's hours. */
export type WeekForm = Record<number, DayForm>;

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const DEFAULT_RANGE: Range = { startMinute: 540, endMinute: 1020 };

const byStart = (a: Range, b: Range) => a.startMinute - b.startMinute;

export function toWeekForm(rules: readonly WeeklyRule[]): WeekForm {
  return Object.fromEntries(
    WEEKDAYS.map((weekday) => {
      const ranges = rules
        .filter((rule) => rule.weekday === weekday)
        .map(({ startMinute, endMinute }) => ({ startMinute, endMinute }))
        .sort(byStart);
      return [weekday, { enabled: ranges.length > 0, ranges }];
    }),
  );
}

/** Flat rules for `PUT /rules`, in form order (the schema reports issues by this index). */
export function fromWeekForm(form: WeekForm): WeeklyRule[] {
  return WEEKDAYS.flatMap((weekday) => {
    const day = form[weekday];
    return day?.enabled ? day.ranges.map((range) => ({ weekday, ...range })) : [];
  });
}

/** Where each flat rule came from, to map schema issues back to a row. */
function origins(form: WeekForm): string[] {
  return WEEKDAYS.flatMap((weekday) => {
    const day = form[weekday];
    return day?.enabled
      ? day.ranges.map((_range, index) => `${String(weekday)}:${String(index)}`)
      : [];
  });
}

/** `weeklyRulesSchema` issues keyed `"<weekday>:<range index>"` (first message wins). */
export function weekIssues(form: WeekForm): Record<string, string> {
  const result = weeklyRulesSchema.safeParse(fromWeekForm(form));
  if (result.success) return {};
  const keys = origins(form);
  const entries = result.error.issues.flatMap((issue) => {
    const key = typeof issue.path[0] === 'number' ? keys[issue.path[0]] : undefined;
    return key === undefined ? [] : [[key, issue.message] as const];
  });
  return Object.fromEntries(entries.reverse());
}

export function orderedWeekdays(weekStart: 'MONDAY' | 'SUNDAY'): number[] {
  return weekStart === 'SUNDAY' ? [7, 1, 2, 3, 4, 5, 6] : [...WEEKDAYS];
}

/** 2026-09-28 was a Monday: ISO weekday w is that date + (w - 1) days. */
export function weekdayName(
  weekday: number,
  locale: string,
  width: 'long' | 'short' = 'long',
): string {
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, 8, 27 + weekday)),
  );
}

const STEP = 15;

export type TimeFormat = 'H12' | 'H24';

/** Every 15 minutes; the last option is 24:00 (end of day). */
export function timeOptions(format: TimeFormat): { value: number; label: string }[] {
  return Array.from({ length: MINUTES_PER_DAY / STEP + 1 }, (_, index) => {
    const value = index * STEP;
    return { value, label: timeLabel(value, format) };
  });
}

export const timeLabel = (minute: number, format: TimeFormat) =>
  minute === MINUTES_PER_DAY
    ? format === 'H12'
      ? '12:00 AM (next day)'
      : '24:00'
    : formatMinute(minute, format);

const HOUR = 60;

/** A new range an hour after the last one ends; null when the day has no room left. */
export function nextRange(ranges: readonly Range[]): Range | null {
  const last = [...ranges].sort(byStart).at(-1);
  if (last === undefined) return DEFAULT_RANGE;
  const startMinute = last.endMinute + HOUR;
  if (startMinute + STEP > MINUTES_PER_DAY) return null;
  return { startMinute, endMinute: Math.min(startMinute + HOUR, MINUTES_PER_DAY) };
}

const MINUTES_PER_HOUR = 60;

/** Minutes covered by a day's ranges. */
export const rangeMinutes = (ranges: readonly Range[]): number =>
  ranges.reduce((sum, range) => sum + Math.max(0, range.endMinute - range.startMinute), 0);

/** "8 h", "7 h 30 min", "45 min". */
export function durationText(minutes: number): string {
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const rest = minutes % MINUTES_PER_HOUR;
  if (hours === 0) return `${String(rest)} min`;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
}
