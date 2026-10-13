import type { EpochMs } from '@scheduler/scheduling/time';

import type { ReminderBooking } from './plan-reminders';

export interface FollowUpKey {
  bookingId: string;
  endUtc: EpochMs;
}

export interface FollowUpPlan {
  jobId: string;
  runAt: EpochMs;
}

const MINUTE_MS = 60_000;
const PATTERN = /^fu_([0-9a-f-]{36})_(\d+)$/;

/**
 * `fu_<bookingId>_<endUtcMs>` (BullMQ refuses `:`). The end time makes a rescheduled booking's
 * follow-up a new id, so a stale job is recognisable; the id is also the email's dedupe key.
 */
export const followUpJobId = ({ bookingId, endUtc }: FollowUpKey): string =>
  `fu_${bookingId}_${String(endUtc)}`;

export function parseFollowUpJobId(jobId: string): FollowUpKey | null {
  const match = PATTERN.exec(jobId);
  if (match === null) return null;
  const [, bookingId = '', end = ''] = match;
  return { bookingId, endUtc: Number(end) };
}

/**
 * Phase 10 M3: one follow-up `offsetMin` after the meeting ends, for confirmed bookings of event
 * types that enable it, while still in the future.
 */
export function planFollowUp(booking: ReminderBooking, now: EpochMs): FollowUpPlan | null {
  const { followUp, endUtc } = booking;
  if (booking.status !== 'CONFIRMED' || followUp === undefined || endUtc === undefined) return null;
  if (!followUp.enabled) return null;
  const runAt = endUtc + followUp.offsetMin * MINUTE_MS;
  if (runAt <= now) return null;
  return { jobId: followUpJobId({ bookingId: booking.bookingId, endUtc }), runAt };
}
