import type { EpochMs } from '@scheduler/scheduling/time';

export type ReminderAudience = 'invitee' | 'owner';

export interface ReminderKey {
  bookingId: string;
  audience: ReminderAudience;
  offsetMin: number;
  startUtc: EpochMs;
}

const PATTERN = /^rem_([0-9a-f-]{36})_(invitee|owner)_(\d+)_(\d+)$/;

/**
 * `rem_<bookingId>_<audience>_<offsetMin>_<startUtcMs>`. BullMQ refuses `:` in custom ids. The
 * start time makes a rescheduled booking's reminders new ids, so stale jobs are recognisable; the
 * same id is the reminder email's dedupe key (one email per booking, audience, offset and start).
 */
export const reminderJobId = ({ bookingId, audience, offsetMin, startUtc }: ReminderKey): string =>
  `rem_${bookingId}_${audience}_${String(offsetMin)}_${String(startUtc)}`;

export function parseReminderJobId(jobId: string): ReminderKey | null {
  const match = PATTERN.exec(jobId);
  if (match === null) return null;
  const [, bookingId = '', audience, offset = '', start = ''] = match;
  return {
    bookingId,
    audience: audience as ReminderAudience,
    offsetMin: Number(offset),
    startUtc: Number(start),
  };
}
