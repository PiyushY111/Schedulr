import { DateTime } from 'luxon';

import type { Interval } from '../intervals/interval';

import { InvalidDateError } from './errors';
import type { EpochMs, IanaZone, LocalDate, Weekday } from './types';

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Dates are zone-free, so their arithmetic happens in UTC where every day is 24 h. */
const asUtcDay = (date: LocalDate) => DateTime.fromISO(date, { zone: 'utc' });
const toLocalDate = (value: DateTime): LocalDate => value.toISODate() as LocalDate;

export function parseLocalDate(value: string): LocalDate {
  if (!LOCAL_DATE.test(value) || !DateTime.fromISO(value, { zone: 'utc' }).isValid) {
    throw new InvalidDateError(value, 'a real date (YYYY-MM-DD)');
  }
  return value as LocalDate;
}

export const localDateOf = (instant: EpochMs, zone: IanaZone): LocalDate =>
  toLocalDate(DateTime.fromMillis(instant, { zone }));

export const addDays = (date: LocalDate, days: number): LocalDate =>
  toLocalDate(asUtcDay(date).plus({ days }));

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: LocalDate, to: LocalDate): number =>
  asUtcDay(to).diff(asUtcDay(from), 'days').days;

export const weekdayOf = (date: LocalDate): Weekday => asUtcDay(date).weekday as Weekday;

/** The first day of the week holding `date`, for weeks starting on Monday (1) or Sunday (7). */
export function startOfLocalWeek(date: LocalDate, weekStart: 1 | 7): LocalDate {
  return addDays(date, -((weekdayOf(date) - weekStart + 7) % 7));
}

/** Every local date that `[start, end)` touches in `zone`, in order. */
export function eachLocalDate(range: Interval, zone: IanaZone): LocalDate[] {
  if (range.end <= range.start) return [];
  const last = localDateOf(range.end - 1, zone);
  const dates: LocalDate[] = [];
  for (let date = localDateOf(range.start, zone); date <= last; date = addDays(date, 1)) {
    dates.push(date);
  }
  return dates;
}
