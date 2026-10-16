import type { Interval } from '../../../intervals';
import type { LocalDate } from '../../../time';

import type { OwnerCalendar } from './owner-calendar';
import type { CandidateCheck } from './types';

/** Bookings counted by the owner-local day they start on. */
export function countByStartDay(
  bookings: readonly Interval[],
  calendar: OwnerCalendar,
): Map<LocalDate, number> {
  const counts = new Map<LocalDate, number>();
  for (const { start } of bookings) {
    const day = calendar.dayOf(start);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return counts;
}

/** A day that already holds `limit` bookings offers nothing more. */
export function maxPerDayCheck(
  limit: number,
  bookings: readonly Interval[],
  calendar: OwnerCalendar,
): CandidateCheck {
  const perDay = countByStartDay(bookings, calendar);
  return (candidate) => (perDay.get(calendar.dayOf(candidate.start)) ?? 0) < limit;
}
