import type { Interval } from '../../../intervals';
import { overlaps } from '../../../intervals';
import { localRangeToUtc, weekdayOf } from '../../../time';
import type { IanaZone, LocalDate, MinuteOfDay } from '../../../time';

import type { OwnerCalendar } from './owner-calendar';
import type { CandidateCheck } from './types';

export interface FocusBlockConfig {
  weekdays: readonly number[];
  startMinute: MinuteOfDay;
  endMinute: MinuteOfDay;
}

/** The block's UTC interval on one owner-local date, or null when it does not apply that day. */
export function focusIntervalOn(
  block: FocusBlockConfig,
  date: LocalDate,
  zone: IanaZone,
): Interval | null {
  if (!block.weekdays.includes(weekdayOf(date))) return null;
  // Wall-clock minutes resolved per date: 09:00–11:00 stays 09:00–11:00 across DST changes.
  return localRangeToUtc(date, block.startMinute, block.endMinute, zone);
}

/** A candidate overlapping a focus block (owner-local wall clock) is refused. */
export function focusBlockCheck(
  block: FocusBlockConfig,
  zone: IanaZone,
  calendar: OwnerCalendar,
): CandidateCheck {
  const cache = new Map<LocalDate, Interval | null>();
  const on = (date: LocalDate) => {
    if (!cache.has(date)) cache.set(date, focusIntervalOn(block, date, zone));
    return cache.get(date) ?? null;
  };
  return (candidate) =>
    !calendar.datesOf(candidate).some((date) => {
      const focus = on(date);
      return focus !== null && overlaps(focus, candidate);
    });
}
