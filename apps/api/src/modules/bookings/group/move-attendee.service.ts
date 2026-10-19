import type { EpochMs } from '@scheduler/scheduling';

import { NotFoundError } from '../../../lib/errors';
import type { SlotCheck } from '../../availability/service';
import { AlreadyJoinedError, SeatsFullError } from '../booking-db-errors';
import type { BookingTx } from '../booking.repository';
import { refusalFor } from '../errors';
import { rescheduleBlockedBy } from '../policy';
import type { PolicyRule, PolicySettings } from '../policy';

import type { NewAttendee, NewSession } from './group.repository';

export interface SeatMove {
  attendeeId: string;
  eventTypeId: string;
  /** The new start (same event, same duration). */
  start: EpochMs;
  /** Opened when nobody has a seat at the new time yet. */
  session: NewSession;
  /** The attendee's new manage and .ics links (the old ones are revoked). */
  tokens: NewAttendee['tokens'];
  now: EpochMs;
  policy: PolicySettings;
  refuse: (rule: PolicyRule) => Error;
}

export interface Moved {
  bookingId: string;
  version: number;
  previousBookingId: string;
  previousVersion: number;
  /** The attendee held the last seat of the session they left: it is cancelled (D2). */
  previousSessionCancelled: boolean;
}

/**
 * Moves one attendee to another session of the same event, atomically, inside the booking
 * transaction. Both sessions are locked (the host lock already serialises everything for one
 * host, so two moves A→B and B→A cannot deadlock). Leaving the last seat cancels the old session
 * first, so the new time may overlap it; the new session must have a seat and pass the slot
 * check like any join. Any refusal rolls everything back: the attendee keeps their seat.
 */
export async function moveSeat(
  tx: BookingTx,
  move: SeatMove,
  check: (excludeBookingId: string | undefined) => Promise<SlotCheck>,
): Promise<Moved> {
  const attendee = await tx.group.findAttendee(move.attendeeId);
  if (attendee === null) throw new NotFoundError('Not found');
  const from = await tx.group.lockSessionById(attendee.bookingId);
  if (from === null) throw new NotFoundError('Not found');
  // Phase 12 M2: a request waiting for approval cannot move; withdraw it and ask again.
  const rule =
    attendee.status === 'CONFIRMED'
      ? rescheduleBlockedBy(
          { status: from.status, start: from.start, rescheduleCount: attendee.rescheduleCount },
          move.policy,
          move.now,
        )
      : 'not_active';
  if (rule !== null) throw move.refuse(rule);
  if (from.start === move.start) throw new AlreadyJoinedError();

  const target = await tx.group.lockSession(move.eventTypeId, move.start);
  if (target !== null && target.seatsTaken >= target.seatLimit) throw new SeatsFullError();
  const emptied = from.seatsTaken <= 1;
  if (emptied) await tx.cancel(from.id, { reason: null, by: 'invitee', now: move.now });
  const outcome = await check(emptied ? from.id : undefined);
  if (outcome !== 'ok') throw refusalFor(outcome);
  const toId = target?.id ?? (await tx.group.insertSession(move.session)).id;
  const counts = await tx.group.moveAttendee(attendee, toId, move.tokens, move.now);
  return {
    bookingId: toId,
    version: counts.to.version,
    previousBookingId: from.id,
    previousVersion: counts.from.version,
    previousSessionCancelled: emptied,
  };
}
