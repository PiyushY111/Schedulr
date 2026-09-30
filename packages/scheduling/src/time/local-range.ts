import type { Interval } from '../intervals/interval';

import { addDays } from './calendar';
import type { IanaZone, LocalDate, MinuteOfDay } from './types';
import { startOfLocalDay, wallTimeToUtc } from './wall-time';

/** A wall-clock range on one local date in UTC; `null` when nothing is left (all inside a gap). */
export function localRangeToUtc(
  date: LocalDate,
  startMinute: MinuteOfDay,
  endMinute: MinuteOfDay,
  zone: IanaZone,
): Interval | null {
  const start = wallTimeToUtc(date, startMinute, zone, 'start');
  const end = wallTimeToUtc(date, endMinute, zone, 'end');
  return end > start ? { start, end } : null;
}

/** The whole local day: 23, 24 or 25 hours long. */
export const localDayBounds = (date: LocalDate, zone: IanaZone): Interval => ({
  start: startOfLocalDay(date, zone),
  end: startOfLocalDay(addDays(date, 1), zone),
});
