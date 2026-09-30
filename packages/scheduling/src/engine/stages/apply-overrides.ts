import { merge, subtract } from '../../intervals';
import type { Interval } from '../../intervals';
import { localDayBounds, localRangeToUtc } from '../../time';
import type { IanaZone } from '../../time';
import type { DateOverrideInput } from '../types';

/**
 * Stage 2: an override replaces its whole host-local date. The weekly hours of that date go, and
 * its own ranges (none when unavailable; empty custom hours mean the same) come in.
 */
export function applyOverrides(
  base: readonly Interval[],
  overrides: readonly DateOverrideInput[],
  zone: IanaZone,
): Interval[] {
  if (overrides.length === 0) return [...base];
  const replaced = overrides.map((override) => localDayBounds(override.date, zone));
  const added = overrides.flatMap((override) =>
    override.unavailable
      ? []
      : override.ranges
          .map((range) => localRangeToUtc(override.date, range.startMinute, range.endMinute, zone))
          .filter((hour): hour is Interval => hour !== null),
  );
  return merge(subtract(base, replaced), added);
}
