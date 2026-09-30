import { MINUTE_MS } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import type { PolicyRule } from '@scheduler/shared';

export type { PolicyRule };

export interface PolicyBooking {
  status: string;
  start: EpochMs;
  rescheduleCount: number;
}

export interface PolicySettings {
  rescheduleMinNoticeMin: number | null;
  cancelMinNoticeMin: number | null;
  maxReschedules: number | null;
}

/** `null` = allowed; otherwise the rule that forbids it. */
export type PolicyOutcome = PolicyRule | null;

function common(booking: PolicyBooking, noticeMin: number | null, now: EpochMs): PolicyOutcome {
  if (booking.status !== 'CONFIRMED') return 'not_active';
  if (now >= booking.start) return 'started';
  if (noticeMin !== null && booking.start - now < noticeMin * MINUTE_MS) return 'notice';
  return null;
}

/** The event's reschedule policy (Phase 3 settings): active, not started, notice, max count. */
export function rescheduleBlockedBy(
  booking: PolicyBooking,
  settings: PolicySettings,
  now: EpochMs,
): PolicyOutcome {
  const rule = common(booking, settings.rescheduleMinNoticeMin, now);
  if (rule !== null) return rule;
  if (settings.maxReschedules !== null && booking.rescheduleCount >= settings.maxReschedules) {
    return 'max_reschedules';
  }
  return null;
}

/** The event's cancel policy: active, not started, cancel notice. */
export const cancelBlockedBy = (
  booking: PolicyBooking,
  settings: PolicySettings,
  now: EpochMs,
): PolicyOutcome => common(booking, settings.cancelMinNoticeMin, now);
