import { clamp } from '../../intervals';
import type { Interval } from '../../intervals';
import { addDays, localDateOf, MINUTE_MS, startOfLocalDay, weekdayOf } from '../../time';
import type { EpochMs, IanaZone, LocalDate } from '../../time';
import type { BookingWindow } from '../types';

const LAST_BUSINESS_DAY = 5;

/** The last date `days` business days (Mon–Fri) after `today`. */
function addBusinessDays(today: LocalDate, days: number): LocalDate {
  let date = today;
  for (let counted = 0; counted < days;) {
    date = addDays(date, 1);
    if (weekdayOf(date) <= LAST_BUSINESS_DAY) counted += 1;
  }
  return date;
}

/** How far ahead the booking window reaches, in UTC. Dates are whole host-local days. */
export function windowBounds(now: EpochMs, window: BookingWindow, zone: IanaZone): Interval {
  switch (window.type) {
    case 'rolling': {
      const today = localDateOf(now, zone);
      const last = window.businessDaysOnly
        ? addBusinessDays(today, window.days)
        : addDays(today, window.days);
      return { start: -Infinity, end: startOfLocalDay(addDays(last, 1), zone) };
    }
    case 'range':
      return {
        start: startOfLocalDay(window.start, zone),
        end: startOfLocalDay(addDays(window.end, 1), zone),
      };
    case 'indefinite':
      return { start: -Infinity, end: Infinity };
  }
}

/**
 * Stage 4: clip to the requested range, the minimum notice and the booking window. The start may
 * be off-grid (10:07 + 2 h = 12:07); stage 5 aligns slots.
 */
export function applyNoticeAndWindow(
  avail: readonly Interval[],
  now: EpochMs,
  minNoticeMin: number,
  window: BookingWindow,
  zone: IanaZone,
  range: Interval,
): Interval[] {
  const bounds = windowBounds(now, window, zone);
  const start = Math.max(range.start, now + minNoticeMin * MINUTE_MS, bounds.start);
  const end = Math.min(range.end, bounds.end);
  return start < end ? clamp(avail, { start, end }) : [];
}
