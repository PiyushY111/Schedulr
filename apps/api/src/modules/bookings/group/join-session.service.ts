import type { EpochMs } from '@scheduler/scheduling';

import type { SlotCheck } from '../../availability/service';
import { SeatsFullError } from '../booking-db-errors';
import type { BookingTx, NewBooking } from '../booking.repository';
import { refusalFor } from '../errors';

import type { NewAttendee, NewSession } from './group.repository';

export interface JoinRequest {
  eventTypeId: string;
  start: EpochMs;
  /** The session to open when nobody has joined this time yet. */
  session: NewSession;
  attendee: NewAttendee;
  actor: 'invitee' | 'owner';
  /** Phase 13 M6: live waitlist offers hold seats until `now` passes their window. */
  now: EpochMs;
  /** Phase 13 M6: joining through this entry's offer (its own held seat is theirs). */
  waitlistEntryId?: string | undefined;
}

export interface Joined {
  bookingId: string;
  attendeeId: string;
  /** The session's version after the join (the calendar write's version). */
  version: number;
  /** True for the first joiner: the session was opened by this request. */
  opened: boolean;
}

/**
 * Takes one seat of a group session, inside the booking transaction (the host lock is held, so
 * joins for one host run one at a time; the `FOR UPDATE` row lock and the seats CHECK constraint
 * back that up). A full session is `SeatsFullError`; otherwise the slot is re-checked like any
 * booking (`check` runs on the transaction: the engine offers a session while it has seats), and
 * the first joiner opens the session. Overlaps surface as `SlotTakenError` from the insert.
 */
export async function joinGroupSession(
  tx: BookingTx,
  request: JoinRequest,
  check: () => Promise<SlotCheck>,
): Promise<Joined> {
  const existing = await tx.group.lockSession(request.eventTypeId, request.start);
  const offered = await tx.waitlist.offeredSeats(
    request.eventTypeId,
    request.start,
    request.now,
    request.waitlistEntryId,
  );
  const seatLimit = existing?.seatLimit ?? request.session.seatLimit;
  if ((existing?.seatsTaken ?? 0) + offered >= seatLimit) throw new SeatsFullError();
  const outcome = await check();
  if (outcome !== 'ok') throw refusalFor(outcome);
  const bookingId = existing?.id ?? (await tx.group.insertSession(request.session)).id;
  const { attendeeId, version } = await tx.group.addAttendee(
    bookingId,
    request.attendee,
    request.actor,
  );
  return { bookingId, attendeeId, version, opened: existing === null };
}

/**
 * Phase 12: a group booking request as the session it would open and the attendee it adds (the
 * session has no idempotency key or links of its own: each attendee has theirs).
 */
export function groupJoinOf(
  booking: NewBooking,
  seatLimit: number,
): { session: NewSession; attendee: NewAttendee } {
  return {
    session: {
      uid: booking.uid,
      eventTypeId: booking.eventTypeId,
      hostId: booking.hostId,
      start: booking.start,
      end: booking.end,
      durationMin: booking.durationMin,
      inviteeTimeZone: booking.inviteeTimeZone,
      title: booking.title,
      location: booking.location,
      seatLimit,
      // Phase 12 M2: a session opened by a request waits for its first approval.
      approvalExpiresAt: booking.approvalExpiresAt ?? null,
    },
    attendee: {
      ...booking.invitee,
      idempotencyKey: booking.idempotencyKey,
      requestHash: booking.requestHash,
      answers: booking.answers,
      tokens: booking.tokens,
      approvalExpiresAt: booking.approvalExpiresAt ?? null,
    },
  };
}
