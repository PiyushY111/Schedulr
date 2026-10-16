import type { Interval } from '../../../intervals';
import type { LocalDate } from '../../../time';

import type { OwnerCalendar } from './owner-calendar';
import type { CandidateCheck } from './types';

/** A week (starting on the owner's `weekStart`) that already holds `limit` bookings is full. */
export function maxPerWeekCheck(
  limit: number,
  bookings: readonly Interval[],
  calendar: OwnerCalendar,
): CandidateCheck {
  const perWeek = new Map<LocalDate, number>();
  for (const { start } of bookings) {
    const week = calendar.weekOf(start);
    perWeek.set(week, (perWeek.get(week) ?? 0) + 1);
  }
  return (candidate) => (perWeek.get(calendar.weekOf(candidate.start)) ?? 0) < limit;
}
