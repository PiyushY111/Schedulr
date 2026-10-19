import { toIsoUtc } from '../time/format';
import type { EpochMs, IanaZone } from '../time/types';
import { DAY_MS, MINUTE_MS } from '../time/types';
import { offsetAt } from '../time/zone';

import { intervalWeeksOf } from './expand';
import type { RecurrenceFreq } from './expand';

/**
 * The series rule as RFC 5545 writes it (`RRULE:` value, without the name). `until` replaces the
 * count once the later occurrences were cancelled; with a `DTSTART;TZID=` it must be UTC.
 */
export function rruleOf(rule: { freq: RecurrenceFreq; count: number; until?: EpochMs }): string {
  const end =
    rule.until === undefined
      ? `COUNT=${String(rule.count)}`
      : `UNTIL=${icsUtcDateTime(rule.until)}`;
  return `FREQ=WEEKLY;INTERVAL=${String(intervalWeeksOf(rule.freq))};${end}`;
}

const compact = (iso: string) => iso.slice(0, 19).replace(/[-:]/g, '');

/** `20261102T150000Z`. */
export const icsUtcDateTime = (instant: EpochMs): string => `${compact(toIsoUtc(instant))}Z`;

/** `20261102T100000`: the wall time in `zone`, for `DTSTART;TZID=` and `EXDATE;TZID=`. */
export const icsLocalDateTime = (instant: EpochMs, zone: IanaZone): string =>
  compact(toIsoUtc(instant + offsetAt(zone, instant) * MINUTE_MS));

export interface ZoneTransition {
  /** The first instant on the new offset. */
  at: EpochMs;
  /** UTC offsets in minutes. */
  offsetBefore: number;
  offsetAfter: number;
}

/** The first minute on `after`, between `lo` (still on the old offset) and `hi`. */
function firstMinuteOn(zone: IanaZone, lo: EpochMs, hi: EpochMs, after: number): EpochMs {
  let low = lo;
  let high = hi;
  while (high - low > MINUTE_MS) {
    const mid = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS;
    if (offsetAt(zone, mid) === after) high = mid;
    else low = mid;
  }
  return high;
}

/**
 * Offset changes of `zone` within [from, to), for a VTIMEZONE. Sampled daily (no zone changes
 * twice in a day), each found to the minute.
 */
export function zoneTransitions(zone: IanaZone, from: EpochMs, to: EpochMs): ZoneTransition[] {
  const transitions: ZoneTransition[] = [];
  let previous = offsetAt(zone, from);
  for (let day = from; day < to; day += DAY_MS) {
    const next = Math.min(day + DAY_MS, to);
    const offset = offsetAt(zone, next);
    if (offset !== previous) {
      transitions.push({
        at: firstMinuteOn(zone, day, next, offset),
        offsetBefore: previous,
        offsetAfter: offset,
      });
      previous = offset;
    }
  }
  return transitions;
}
