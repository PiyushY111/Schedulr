import type { Interval } from '../../intervals';
import {
  addDays,
  DAY_MS,
  eachLocalDate,
  MINUTE_MS,
  MINUTES_PER_DAY,
  offsetAt,
  resolveWallTime,
  startOfLocalDay,
} from '../../time';
import type { EpochMs, IanaZone, LocalDate } from '../../time';
import type { Slot } from '../types';

/**
 * Candidate starts on one host-local date: local midnight + k·step (decision D3). On a normal day
 * that is plain arithmetic; on a DST day each wall time is resolved — a gap time has no start, and
 * a repeated time (fall-back) starts twice.
 */
function gridOf(date: LocalDate, stepMin: number, zone: IanaZone): EpochMs[] {
  const start = startOfLocalDay(date, zone);
  const end = startOfLocalDay(addDays(date, 1), zone);
  const steps = Math.ceil(MINUTES_PER_DAY / stepMin);
  if (end - start === DAY_MS && offsetAt(zone, start) === offsetAt(zone, end - 1)) {
    return Array.from({ length: steps }, (_, k) => start + k * stepMin * MINUTE_MS);
  }
  return Array.from({ length: steps }, (_, k) => resolveWallTime(date, k * stepMin, zone)).flatMap(
    (resolution) => {
      switch (resolution.kind) {
        case 'exact':
          return [resolution.instant];
        case 'ambiguous':
          return [resolution.earlier, resolution.later];
        case 'gap':
          return [];
      }
    },
  );
}

/**
 * Stage 5: every grid start whose whole meeting `[s, s + duration)` fits inside one availability
 * interval. `avail` is normalized, so starts and intervals are walked together once.
 */
export function chopIntoSlots(
  avail: readonly Interval[],
  durationMin: number,
  stepMin: number,
  zone: IanaZone,
): Slot[] {
  const durationMs = durationMin * MINUTE_MS;
  const dates = [...new Set(avail.flatMap((hours) => eachLocalDate(hours, zone)))].sort();
  const candidates = [...new Set(dates.flatMap((date) => gridOf(date, stepMin, zone)))].sort(
    (a, b) => a - b,
  );
  const slots: Slot[] = [];
  let index = 0;
  for (const start of candidates) {
    while ((avail[index]?.end ?? Infinity) < start + durationMs && index < avail.length) index += 1;
    const hours = avail[index];
    if (hours === undefined) break;
    if (hours.start <= start) slots.push({ start, end: start + durationMs });
  }
  return slots;
}
