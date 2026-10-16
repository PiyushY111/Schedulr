import type { Interval } from '../../../intervals';
import { localDateOf, startOfLocalWeek, weekdayOf } from '../../../time';
import type { EpochMs, IanaZone, LocalDate, Weekday } from '../../../time';

/**
 * Owner-local day/week keys, memoised: a 60-day run asks for the same few hundred dates
 * thousands of times, and each Luxon conversion is comparatively slow.
 */
export interface OwnerCalendar {
  dayOf(instant: EpochMs): LocalDate;
  weekOf(instant: EpochMs): LocalDate;
  weekdayOf(instant: EpochMs): Weekday;
  /** Every owner-local date a non-empty interval touches (one or two for a slot). */
  datesOf(interval: Interval): LocalDate[];
}

const HOUR_MS = 3_600_000;

export function ownerCalendar(zone: IanaZone, weekStart: 1 | 7): OwnerCalendar {
  // Offsets change on the hour or half hour at most: key by the 15-minute bucket is exact.
  const days = new Map<number, LocalDate>();
  const bucket = (instant: EpochMs) => Math.floor(instant / (HOUR_MS / 4));
  const dayOf = (instant: EpochMs): LocalDate => {
    const key = bucket(instant);
    const cached = days.get(key);
    if (cached !== undefined) return cached;
    const date = localDateOf(instant, zone);
    days.set(key, date);
    return date;
  };
  return {
    dayOf,
    weekOf: (instant) => startOfLocalWeek(dayOf(instant), weekStart),
    weekdayOf: (instant) => weekdayOf(dayOf(instant)),
    datesOf: ({ start, end }) => {
      const first = dayOf(start);
      const last = dayOf(Math.max(start, end - 1));
      return first === last ? [first] : [first, last];
    },
  };
}
