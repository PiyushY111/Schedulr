import { normalize, pad } from '../../intervals';
import type { Interval } from '../../intervals';
import { DAY_MS, eachLocalDate, localRangeToUtc, weekdayOf } from '../../time';
import type { IanaZone } from '../../time';
import type { WeeklyRule } from '../types';

/**
 * Stage 1: weekly rules → UTC intervals, one host-local date at a time (so DST days keep their wall
 * clock). Dates a day either side of `range` are included for zones far from UTC; stage 4 clamps.
 */
export function expandWorkingHours(
  rules: readonly WeeklyRule[],
  zone: IanaZone,
  range: Interval,
): Interval[] {
  if (rules.length === 0) return [];
  const hours = eachLocalDate(pad(range, DAY_MS, DAY_MS), zone).flatMap((date) => {
    const weekday = weekdayOf(date);
    return rules
      .filter((rule) => rule.weekday === weekday)
      .map((rule) => localRangeToUtc(date, rule.startMinute, rule.endMinute, zone))
      .filter((hour): hour is Interval => hour !== null);
  });
  return normalize(hours);
}
