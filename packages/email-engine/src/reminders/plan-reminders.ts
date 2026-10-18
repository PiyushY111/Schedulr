import type { EpochMs } from '@scheduler/scheduling/time';

import { reminderJobId } from './reminder-job-id';
import type { ReminderAudience } from './reminder-job-id';

export type { ReminderAudience } from './reminder-job-id';

export interface ReminderSettings {
  offsetsMin: readonly number[];
  invitee: boolean;
  owner: boolean;
}

/** What reminders are planned from (one booking row and its event type's settings). */
export interface ReminderBooking {
  bookingId: string;
  startUtc: EpochMs;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED' | 'DECLINED' | 'EXPIRED';
  settings: ReminderSettings;
  /** Phase 10 M3: the follow-up runs `followUp.offsetMin` after the end (absent: none). */
  endUtc?: EpochMs | undefined;
  followUp?: { enabled: boolean; offsetMin: number } | undefined;
}

export interface ReminderPlan {
  audience: ReminderAudience;
  offsetMin: number;
  runAt: EpochMs;
  jobId: string;
}

const MINUTE_MS = 60_000;
/** Booked inside a reminder's window (e.g. 30 min before a 1 h reminder): that one is skipped. */
export const REMINDER_MIN_LEAD_MS = MINUTE_MS;

/**
 * The reminders a booking should get now: per audience and distinct offset, longest first, only
 * those still at least a minute away. PENDING (Phase 12 approvals) and inactive bookings get none.
 */
export function planReminders(booking: ReminderBooking, now: EpochMs): ReminderPlan[] {
  if (booking.status !== 'CONFIRMED') return [];
  const offsets = [...new Set(booking.settings.offsetsMin)].sort((a, b) => b - a);
  const audiences: ReminderAudience[] = [
    ...(booking.settings.invitee ? (['invitee'] as const) : []),
    ...(booking.settings.owner ? (['owner'] as const) : []),
  ];
  return audiences.flatMap((audience) =>
    offsets
      .map((offsetMin) => ({
        audience,
        offsetMin,
        runAt: booking.startUtc - offsetMin * MINUTE_MS,
        jobId: reminderJobId({
          bookingId: booking.bookingId,
          audience,
          offsetMin,
          startUtc: booking.startUtc,
        }),
      }))
      .filter((plan) => plan.runAt > now + REMINDER_MIN_LEAD_MS),
  );
}
