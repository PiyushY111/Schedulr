import { capForDay, warmupDay } from '@scheduler/email-engine';
import { parseStoredWarmupSchedule } from '@scheduler/shared';

/**
 * Phase 10 M10: today's cap per provider group for a sending domain, from its stored schedule
 * (null column = the default ramp). Null = no cap (never started, or warm-up over).
 */
export function warmupCapFor(
  domain: { warmupStartedAt: number | null; warmupSchedule: unknown },
  now: number,
): number | null {
  const day = warmupDay(domain.warmupStartedAt, now);
  if (day === null) return null;
  return capForDay(parseStoredWarmupSchedule(domain.warmupSchedule), day);
}
