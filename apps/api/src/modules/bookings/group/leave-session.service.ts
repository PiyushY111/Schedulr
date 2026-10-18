import type { EpochMs } from '@scheduler/scheduling';

import { NotFoundError } from '../../../lib/errors';
import type { BookingTx } from '../booking.repository';
import { cancelBlockedBy } from '../policy';
import type { PolicyRule, PolicySettings } from '../policy';

import type { SessionAttendee } from './group.repository';

export interface SeatCancellation {
  attendeeId: string;
  /** The session's host (whose lock the transaction holds). */
  hostId: string;
  by: 'owner' | 'invitee';
  reason: string | null;
  now: EpochMs;
  /** The invitee's cancel policy; the owner may cancel any active seat. */
  policy?: PolicySettings;
  /** Thrown when the policy (or the session's state) forbids it. */
  refuse: (rule: PolicyRule) => Error;
}

export const isActiveSeat = (attendee: Pick<SessionAttendee, 'status'>) =>
  attendee.status === 'CONFIRMED' || attendee.status === 'PENDING';

/**
 * Gives one attendee's seat back, inside the booking transaction (host lock held; the session
 * row is locked too). Idempotent: a seat already given up changes nothing. When it was the last
 * seat taken the session itself is cancelled (D2: its calendar event goes too).
 */
export async function cancelSeat(
  tx: BookingTx,
  { attendeeId, hostId, by, reason, now, policy, refuse }: SeatCancellation,
): Promise<'unchanged' | 'cancelled'> {
  const attendee = await tx.group.findAttendee(attendeeId);
  if (attendee === null) throw new NotFoundError('Not found');
  const session = await tx.group.lockSessionById(attendee.bookingId);
  if (session === null) throw new NotFoundError('Not found');
  if (!isActiveSeat(attendee)) return 'unchanged';
  if (session.status !== 'CONFIRMED') throw refuse('not_active');
  if (policy !== undefined) {
    const rule = cancelBlockedBy(
      { status: session.status, start: session.start, rescheduleCount: attendee.rescheduleCount },
      policy,
      now,
    );
    if (rule !== null) throw refuse(rule);
  }
  const { seatsTaken, version } = await tx.group.cancelAttendee(attendee, { reason, by, now });
  const sessionCancelled = seatsTaken === 0;
  if (sessionCancelled) await tx.cancel(session.id, { reason, by, now });
  await tx.outbox('booking.attendee-cancelled', {
    bookingId: session.id,
    hostId,
    // `cancel` bumps the version once more.
    version: sessionCancelled ? version + 1 : version,
    attendeeId,
    cancelledBy: by,
    sessionCancelled,
  });
  return 'cancelled';
}
