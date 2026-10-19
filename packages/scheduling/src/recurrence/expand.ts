import { addDays, localDateOf } from '../time/calendar';
import type { EpochMs, IanaZone, LocalDate, MinuteOfDay } from '../time/types';
import { DAY_MS, MINUTE_MS } from '../time/types';
import { resolveWallTime } from '../time/wall-time';
import { offsetAt } from '../time/zone';

/** Phase 13 M5: weekly or every other week (monthly and custom rules are out of scope). */
export type RecurrenceFreq = 'WEEKLY' | 'BIWEEKLY';

/** Mirrors `recurring_series_count_range` and the event setting's `maxCount` bounds. */
export const SERIES_LIMITS = { minCount: 2, maxCount: 24 } as const;

export const intervalWeeksOf = (freq: RecurrenceFreq): 1 | 2 => (freq === 'WEEKLY' ? 1 : 2);

export interface SeriesSpec {
  /** The first occurrence, as chosen (kept exactly). */
  start: EpochMs;
  durationMin: number;
  /** The zone whose wall time every occurrence keeps (the host schedule's, or the fixed one). */
  zone: IanaZone;
  freq: RecurrenceFreq;
  count: number;
}

export interface Occurrence {
  index: number;
  start: EpochMs;
  end: EpochMs;
  /** The occurrence's date in the series zone. */
  localDate: LocalDate;
  /** Its wall time fell in a spring-forward gap and moved to the transition (Phase 4 D1). */
  shifted: boolean;
}

/** Minutes since local midnight of `instant` in `zone`. */
const localMinuteOf = (instant: EpochMs, zone: IanaZone): MinuteOfDay => {
  const local = instant + offsetAt(zone, instant) * MINUTE_MS;
  return Math.floor((((local % DAY_MS) + DAY_MS) % DAY_MS) / MINUTE_MS);
};

/**
 * The series' occurrences in UTC (pure). Each keeps the first one's wall time in `zone` across
 * DST changes: a time in a spring-forward gap moves to the transition (flagged `shifted`), one
 * that happens twice takes the earlier instant (the Phase 4 range-start rule).
 */
export function expandSeries({ start, durationMin, zone, freq, count }: SeriesSpec): Occurrence[] {
  if (!Number.isInteger(count) || count < SERIES_LIMITS.minCount || count > SERIES_LIMITS.maxCount)
    throw new RangeError(`A series has ${String(SERIES_LIMITS.minCount)}–24 occurrences`);
  const firstDate = localDateOf(start, zone);
  const minute = localMinuteOf(start, zone);
  const stepDays = 7 * intervalWeeksOf(freq);
  return Array.from({ length: count }, (_, index) => {
    const localDate = addDays(firstDate, index * stepDays);
    const at = (instant: EpochMs, shifted = false): Occurrence => ({
      index,
      start: instant,
      end: instant + durationMin * MINUTE_MS,
      localDate,
      shifted,
    });
    if (index === 0) return at(start);
    const resolved = resolveWallTime(localDate, minute, zone);
    switch (resolved.kind) {
      case 'exact':
        return at(resolved.instant);
      case 'ambiguous':
        return at(resolved.earlier);
      case 'gap':
        return at(resolved.transition, true);
    }
  });
}
