import type { BookingStatus, Prisma } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { LocationSnapshot } from '../location-snapshot';
import type { NewTokenRow } from '../token-rows';

/** A group session row, locked for this transaction (`FOR UPDATE`). */
export interface LockedSession {
  id: string;
  uid: string;
  status: BookingStatus;
  start: EpochMs;
  end: EpochMs;
  seatLimit: number;
  seatsTaken: number;
  version: number;
}

export interface NewSession {
  uid: string;
  eventTypeId: string;
  hostId: string;
  start: EpochMs;
  end: EpochMs;
  durationMin: number;
  /** The first joiner's zone (each attendee keeps their own). */
  inviteeTimeZone: string;
  title: string;
  location: LocationSnapshot;
  seatLimit: number;
  /** Phase 12 M2: opened by a request; PENDING until its first attendee is approved. */
  approvalExpiresAt?: EpochMs | null;
}

export interface NewAttendee {
  name: string;
  email: string;
  timeZone: string;
  idempotencyKey: string | null;
  requestHash: string | null;
  rescheduleCount?: number;
  answers: { questionId: string; value: Prisma.InputJsonValue; labelSnapshot: string }[];
  tokens: NewTokenRow[];
  /** Phase 12 M2: a request waiting for the owner until this instant (status PENDING). */
  approvalExpiresAt?: EpochMs | null;
}

/** One attendee of a group session, with what cancelling or moving them needs. */
export interface SessionAttendee {
  id: string;
  bookingId: string;
  name: string;
  email: string;
  timeZone: string | null;
  status: 'CONFIRMED' | 'PENDING' | 'CANCELLED' | 'DECLINED' | 'EXPIRED';
  rescheduleCount: number;
}

export interface GroupTx {
  /** The active session of `eventTypeId` at `start`, locked until commit; null when none. */
  lockSession(eventTypeId: string, start: EpochMs): Promise<LockedSession | null>;
  /** Locks a session by id (any status); null when it is not a session. */
  lockSessionById(bookingId: string): Promise<LockedSession | null>;
  /** Inserts an empty session (no attendees yet). Overlaps surface as `SlotTakenError`. */
  insertSession(session: NewSession): Promise<{ id: string }>;
  /**
   * Adds an active attendee with their answers and own links, takes one seat (the CHECK
   * constraint refuses an oversell) and bumps the session's version (calendar writes).
   */
  addAttendee(
    bookingId: string,
    attendee: NewAttendee,
    actor: 'invitee' | 'owner',
  ): Promise<{ attendeeId: string; version: number }>;
  findAttendee(attendeeId: string): Promise<SessionAttendee | null>;
  /** Marks the attendee cancelled and gives the seat back; returns the session's new counts. */
  cancelAttendee(
    attendee: SessionAttendee,
    change: { reason: string | null; by: 'owner' | 'invitee'; now: EpochMs },
  ): Promise<SeatCount>;
  /**
   * Moves the attendee (and their answers and links) to another session: the seat moves with
   * them. Old links are revoked; `tokens` are the new ones. Returns both sessions' new counts.
   */
  moveAttendee(
    attendee: SessionAttendee,
    toBookingId: string,
    tokens: NewAttendee['tokens'],
    now: EpochMs,
  ): Promise<{ from: SeatCount; to: SeatCount }>;
}

/** A session's seats taken and version after a change. */
export interface SeatCount {
  seatsTaken: number;
  version: number;
}

const sessionOf = (row: {
  id: string;
  uid: string;
  status: BookingStatus;
  start_utc: Date;
  end_utc: Date;
  seat_limit: number;
  seats_taken: number;
  version: number;
}): LockedSession => ({
  id: row.id,
  uid: row.uid,
  status: row.status,
  start: fromDbInstant(row.start_utc),
  end: fromDbInstant(row.end_utc),
  seatLimit: row.seat_limit,
  seatsTaken: row.seats_taken,
  version: row.version,
});

type SessionRow = Parameters<typeof sessionOf>[0];

const tokenRows = (tokens: NewAttendee['tokens'], bookingId: string, attendeeId: string) =>
  tokens.map((token) => ({
    ...token,
    bookingId,
    attendeeId,
    expiresAt: toDbInstant(token.expiresAt),
  }));

/** Group-session writes on the booking transaction (the host lock is already held). */
export function createGroupTx(tx: Prisma.TransactionClient): GroupTx {
  /** One seat taken or given back; bumps the version (the calendar event's attendees change). */
  async function adjustSeats(bookingId: string, delta: number): Promise<SeatCount> {
    const [row] = await tx.$queryRaw<{ seats_taken: number; version: number }[]>`
      UPDATE bookings SET seats_taken = seats_taken + ${delta}, version = version + 1
      WHERE id = ${bookingId}::uuid
      RETURNING seats_taken, version`;
    return { seatsTaken: row?.seats_taken ?? 0, version: row?.version ?? 1 };
  }

  return {
    async lockSession(eventTypeId, start) {
      const [row] = await tx.$queryRaw<SessionRow[]>`
        SELECT id, uid, status, start_utc, end_utc, seat_limit, seats_taken, version
        FROM bookings
        WHERE event_type_id = ${eventTypeId}::uuid AND start_utc = ${toDbInstant(start)}
          AND seat_limit IS NOT NULL AND status IN ('CONFIRMED', 'PENDING')
        FOR UPDATE`;
      return row === undefined ? null : sessionOf(row);
    },

    async lockSessionById(bookingId) {
      const [row] = await tx.$queryRaw<SessionRow[]>`
        SELECT id, uid, status, start_utc, end_utc, seat_limit, seats_taken, version
        FROM bookings WHERE id = ${bookingId}::uuid AND seat_limit IS NOT NULL
        FOR UPDATE`;
      return row === undefined ? null : sessionOf(row);
    },

    async insertSession(session) {
      return tx.booking.create({
        data: {
          uid: session.uid,
          eventTypeId: session.eventTypeId,
          hostId: session.hostId,
          startUtc: toDbInstant(session.start),
          endUtc: toDbInstant(session.end),
          durationMin: session.durationMin,
          inviteeTimeZone: session.inviteeTimeZone,
          title: session.title,
          location: session.location as unknown as Prisma.InputJsonValue,
          icsUid: session.uid,
          seatLimit: session.seatLimit,
          ...(session.approvalExpiresAt === undefined || session.approvalExpiresAt === null
            ? {}
            : { status: 'PENDING', approvalExpiresAt: toDbInstant(session.approvalExpiresAt) }),
          events: { create: { type: 'CREATED', actor: 'invitee' } },
        },
        select: { id: true },
      });
    },

    async addAttendee(bookingId, attendee, actor) {
      const { id } = await tx.attendee.create({
        data: {
          bookingId,
          name: attendee.name,
          email: attendee.email,
          timeZone: attendee.timeZone,
          idempotencyKey: attendee.idempotencyKey,
          requestHash: attendee.requestHash,
          rescheduleCount: attendee.rescheduleCount ?? 0,
          ...(attendee.approvalExpiresAt === undefined || attendee.approvalExpiresAt === null
            ? {}
            : { status: 'PENDING', approvalExpiresAt: toDbInstant(attendee.approvalExpiresAt) }),
        },
        select: { id: true },
      });
      await tx.answer.createMany({
        data: attendee.answers.map((answer) => ({ ...answer, bookingId, attendeeId: id })),
      });
      await tx.bookingToken.createMany({ data: tokenRows(attendee.tokens, bookingId, id) });
      const { version } = await adjustSeats(bookingId, 1);
      await tx.bookingEvent.create({
        data: {
          bookingId,
          type: 'ATTENDEE_ADDED',
          actor,
          detail: { attendeeId: id, email: attendee.email },
        },
      });
      return { attendeeId: id, version };
    },

    async findAttendee(attendeeId) {
      return tx.attendee.findUnique({
        where: { id: attendeeId },
        select: {
          id: true,
          bookingId: true,
          name: true,
          email: true,
          timeZone: true,
          status: true,
          rescheduleCount: true,
        },
      });
    },

    async cancelAttendee(attendee, { reason, by, now }) {
      await tx.attendee.update({
        where: { id: attendee.id },
        data: { status: 'CANCELLED', cancelledAt: toDbInstant(now), cancelReason: reason },
      });
      await tx.bookingToken.updateMany({
        where: { attendeeId: attendee.id, revokedAt: null, purpose: 'MANAGE' },
        data: { revokedAt: toDbInstant(now) },
      });
      await tx.bookingEvent.create({
        data: {
          bookingId: attendee.bookingId,
          type: 'ATTENDEE_CANCELLED',
          actor: by,
          detail: {
            attendeeId: attendee.id,
            email: attendee.email,
            ...(reason === null ? {} : { reason }),
          },
        },
      });
      return adjustSeats(attendee.bookingId, -1);
    },

    async moveAttendee(attendee, toBookingId, tokens, now) {
      const from = attendee.bookingId;
      await tx.attendee.update({
        where: { id: attendee.id },
        data: { bookingId: toBookingId, rescheduleCount: { increment: 1 } },
      });
      await tx.answer.updateMany({
        where: { attendeeId: attendee.id },
        data: { bookingId: toBookingId },
      });
      await tx.bookingToken.updateMany({
        where: { attendeeId: attendee.id, revokedAt: null },
        data: { revokedAt: toDbInstant(now) },
      });
      await tx.bookingToken.createMany({ data: tokenRows(tokens, toBookingId, attendee.id) });
      const left = await adjustSeats(from, -1);
      const joined = await adjustSeats(toBookingId, 1);
      const detail = { attendeeId: attendee.id, email: attendee.email, from, to: toBookingId };
      await tx.bookingEvent.createMany({
        data: [
          { bookingId: from, type: 'ATTENDEE_MOVED', actor: 'invitee', detail },
          { bookingId: toBookingId, type: 'ATTENDEE_ADDED', actor: 'invitee', detail },
        ],
      });
      return { from: left, to: joined };
    },
  };
}
