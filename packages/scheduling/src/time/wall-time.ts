import { addDays } from './calendar';
import type { EpochMs, IanaZone, LocalDate, MinuteOfDay } from './types';
import { HOUR_MS, MINUTE_MS, MINUTES_PER_DAY } from './types';
import { offsetAt } from './zone';

export type WallTimeResolution =
  | { kind: 'exact'; instant: EpochMs }
  /** Fall-back overlap: the wall time happens twice. */
  | { kind: 'ambiguous'; earlier: EpochMs; later: EpochMs }
  /** Spring-forward gap: the wall time never happens; `transition` is when the clocks jump. */
  | { kind: 'gap'; transition: EpochMs };

/** Offsets are sampled this far either side of the naive guess; no zone moves by more. */
const PROBE_MS = 12 * HOUR_MS;

/** The wall time read as if it were UTC. */
function naiveUtc(date: LocalDate, minute: MinuteOfDay): EpochMs {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day, 0, minute);
}

/** The first minute at which the offset is `after`, between an instant still on `before` and `hi`. */
function findTransition(zone: IanaZone, lo: EpochMs, hi: EpochMs, after: number): EpochMs {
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
 * Resolves a wall time explicitly instead of trusting Luxon's defaults (which shift gap times by the
 * gap size and silently pick one side of an overlap). Works for 30/45-minute offsets and 30-minute
 * DST shifts. `minute` must be 0–1439; use `wallTimeToUtc` for 24:00.
 */
export function resolveWallTime(
  date: LocalDate,
  minute: MinuteOfDay,
  zone: IanaZone,
): WallTimeResolution {
  const naive = naiveUtc(date, minute);
  const before = offsetAt(zone, naive - PROBE_MS);
  const after = offsetAt(zone, naive + PROBE_MS);
  const candidates = [...new Set([before, after])]
    .map((offset) => naive - offset * MINUTE_MS)
    .filter((instant) => instant + offsetAt(zone, instant) * MINUTE_MS === naive)
    .sort((a, b) => a - b);
  const [first, second] = candidates;
  if (first !== undefined && second !== undefined) {
    return { kind: 'ambiguous', earlier: first, later: second };
  }
  if (first !== undefined) return { kind: 'exact', instant: first };
  return {
    kind: 'gap',
    transition: findTransition(zone, naive - PROBE_MS, naive + PROBE_MS, after),
  };
}

/**
 * Wall time → UTC with the phase's DST policy: a gap resolves to the transition (D1); an overlap
 * gives a range start the earlier instant and a range end the later one (D2), so ranges cover
 * the repeated hour. 1440 is the next local midnight (itself resolved by the same policy).
 */
export function wallTimeToUtc(
  date: LocalDate,
  minute: MinuteOfDay,
  zone: IanaZone,
  edge: 'start' | 'end',
): EpochMs {
  if (minute === MINUTES_PER_DAY) return wallTimeToUtc(addDays(date, 1), 0, zone, 'start');
  const resolution = resolveWallTime(date, minute, zone);
  switch (resolution.kind) {
    case 'exact':
      return resolution.instant;
    case 'ambiguous':
      return edge === 'start' ? resolution.earlier : resolution.later;
    case 'gap':
      return resolution.transition;
  }
}

/** Local midnight, which some zones skip (then the first instant of the day). */
export const startOfLocalDay = (date: LocalDate, zone: IanaZone): EpochMs =>
  wallTimeToUtc(date, 0, zone, 'start');
