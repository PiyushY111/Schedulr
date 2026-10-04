import type { Interval } from '../../../intervals';
import { MINUTE_MS } from '../../../time';
import type { LocalDate } from '../../../time';

import type { OwnerCalendar } from './owner-calendar';
import type { CandidateCheck } from './types';

/**
 * Booked minutes per owner-local day (by start day) plus the candidate's own length may not
 * exceed `limitMin`.
 */
export function maxHoursPerDayCheck(
  limitMin: number,
  bookings: readonly Interval[],
  calendar: OwnerCalendar,
): CandidateCheck {
  const booked = new Map<LocalDate, number>();
  for (const { start, end } of bookings) {
    const day = calendar.dayOf(start);
    booked.set(day, (booked.get(day) ?? 0) + (end - start));
  }
  const limitMs = limitMin * MINUTE_MS;
  return (candidate) =>
    (booked.get(calendar.dayOf(candidate.start)) ?? 0) + (candidate.end - candidate.start) <=
    limitMs;
}
