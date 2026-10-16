import { localDateOf, startOfLocalWeek } from '../../time';
import type { EpochMs, IanaZone } from '../../time';
import type { EngineSettings, Slot } from '../types';

type Limits = Pick<EngineSettings, 'dailyLimit' | 'weeklyLimit' | 'weekStart'>;

function countBy(starts: readonly EpochMs[], key: (start: EpochMs) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const start of starts) counts.set(key(start), (counts.get(key(start)) ?? 0) + 1);
  return counts;
}

/**
 * Stage 6: hide every slot of a host-local day or week that already has its limit of **bookings**
 * (limits count bookings, not slots; the Phase 6 booking transaction re-checks them).
 */
export function applyLimits(
  slots: readonly Slot[],
  existingStarts: readonly EpochMs[],
  limits: Limits,
  zone: IanaZone,
): Slot[] {
  const { dailyLimit, weeklyLimit, weekStart } = limits;
  if (dailyLimit === null && weeklyLimit === null) return [...slots];
  const day = (start: EpochMs) => localDateOf(start, zone);
  const week = (start: EpochMs) => startOfLocalWeek(day(start), weekStart);
  const perDay = countBy(existingStarts, day);
  const perWeek = countBy(existingStarts, week);
  return slots.filter(
    (slot) =>
      (dailyLimit === null || (perDay.get(day(slot.start)) ?? 0) < dailyLimit) &&
      (weeklyLimit === null || (perWeek.get(week(slot.start)) ?? 0) < weeklyLimit),
  );
}
