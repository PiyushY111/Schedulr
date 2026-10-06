import {
  addDays,
  daysBetween,
  parseLocalDate,
  startOfLocalDay,
  startOfLocalWeek,
  toIsoUtc,
} from '../../../lib/time.ts';
import type { IanaZone, LocalDate } from '../../../lib/time.ts';
import { monthOf, shiftMonth } from '../../availability/lib/calendar.ts';

/** `agenda` is the list alternative (small screens): the week as a list. */
export const CALENDAR_VIEWS = ['day', 'week', 'month', 'agenda'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

export type WeekStart = 'MONDAY' | 'SUNDAY';

const weekStartDay = (weekStart: WeekStart): 1 | 7 => (weekStart === 'SUNDAY' ? 7 : 1);

const daysFrom = (first: LocalDate, count: number): LocalDate[] =>
  Array.from({ length: count }, (_, index) => addDays(first, index));

/**
 * The owner-local dates a view shows around `date`: one day, the owner's week, or the month
 * padded to whole weeks.
 */
export function visibleDates(view: CalendarView, date: string, weekStart: WeekStart): LocalDate[] {
  const day = parseLocalDate(date);
  if (view === 'day') return [day];
  if (view === 'week' || view === 'agenda') {
    return daysFrom(startOfLocalWeek(day, weekStartDay(weekStart)), 7);
  }
  const month = monthOf(date);
  const first = startOfLocalWeek(parseLocalDate(`${month}-01`), weekStartDay(weekStart));
  const lastOfMonth = addDays(parseLocalDate(`${shiftMonth(month, 1)}-01`), -1);
  const last = addDays(startOfLocalWeek(lastOfMonth, weekStartDay(weekStart)), 6);
  return daysFrom(first, daysBetween(first, last) + 1);
}

/** `GET /calendar` bounds for those dates: local midnight to the next local midnight (UTC). */
export function rangeOf(dates: readonly LocalDate[], zone: IanaZone): { from: string; to: string } {
  const first = dates[0];
  const last = dates.at(-1);
  if (first === undefined || last === undefined) throw new Error('A view always has dates');
  return {
    from: toIsoUtc(startOfLocalDay(first, zone)),
    to: toIsoUtc(startOfLocalDay(addDays(last, 1), zone)),
  };
}

/** The date the ◀ ▶ buttons move to. A month step lands on the 1st (always valid). */
export function shiftDate(view: CalendarView, date: string, delta: number): string {
  const day = parseLocalDate(date);
  switch (view) {
    case 'day':
      return addDays(day, delta);
    case 'week':
    case 'agenda':
      return addDays(day, 7 * delta);
    case 'month':
      return `${shiftMonth(monthOf(date), delta)}-01`;
  }
}

export const isCalendarView = (value: string | null): value is CalendarView =>
  value !== null && (CALENDAR_VIEWS as readonly string[]).includes(value);
