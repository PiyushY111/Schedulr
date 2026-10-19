import type { Prisma, PrismaClient } from './generated/prisma/client';

type Client = PrismaClient | Prisma.TransactionClient;

/** Phase 12 M2: a one-on-one request is its booking; a group request is one attendee (D1). */
export interface RequestTarget {
  bookingId: string;
  attendeeId?: string | undefined;
}

export type RequestOutcome = 'CONFIRMED' | 'DECLINED' | 'EXPIRED';

export interface DecidedRequest {
  bookingId: string;
  hostId: string;
  attendeeId: string | null;
  /** The booking's version after the change (the calendar write's version). */
  version: number;
  /** The booking's end (new links expire 30 days after it). */
  end: Date;
  /** Group: this approval confirmed a session that was waiting for its first yes. */
  sessionConfirmed: boolean;
  /** Group: the last seat was released and the session closed with the same outcome. */
  sessionClosed: boolean;
}

export interface DecideOptions {
  now: Date;
  by: 'owner' | 'system';
  /** The owner's note with a decline (sent to the invitee). */
  reason?: string | null | undefined;
}

const HISTORY = { CONFIRMED: 'APPROVED', DECLINED: 'DECLINED', EXPIRED: 'EXPIRED' } as const;

interface SessionRow {
  id: string;
  host_id: string;
  status: string;
  seats_taken: number;
  version: number;
  end_utc: Date;
}

async function bookingDecision(
  client: Client,
  bookingId: string,
  outcome: RequestOutcome,
  { now, by }: DecideOptions,
): Promise<DecidedRequest | null> {
  const [row] = await client.$queryRaw<{ host_id: string; version: number; end_utc: Date }[]>`
    UPDATE bookings
    SET status = ${outcome}::booking_status, decided_at = ${now}, decided_by = ${by},
        version = version + 1, updated_at = ${now}
    WHERE id = ${bookingId}::uuid AND status = 'PENDING' AND seat_limit IS NULL
    RETURNING host_id, version, end_utc`;
  if (row === undefined) return null;
  return {
    bookingId,
    hostId: row.host_id,
    attendeeId: null,
    version: row.version,
    end: row.end_utc,
    sessionConfirmed: false,
    sessionClosed: false,
  };
}

async function attendeeDecision(
  client: Client,
  { bookingId, attendeeId }: { bookingId: string; attendeeId: string },
  outcome: RequestOutcome,
  { now, by }: DecideOptions,
): Promise<DecidedRequest | null> {
  // The session first, so every change to it (joins, other decisions) waits its turn.
  const [session] = await client.$queryRaw<SessionRow[]>`
    SELECT id, host_id, status, seats_taken, version, end_utc FROM bookings
    WHERE id = ${bookingId}::uuid AND seat_limit IS NOT NULL FOR UPDATE`;
  if (session === undefined) return null;
  const changed = await client.$executeRaw`
    UPDATE attendees SET status = ${outcome}::attendee_status
    WHERE id = ${attendeeId}::uuid AND booking_id = ${bookingId}::uuid AND status = 'PENDING'`;
  if (changed === 0) return null;
  const confirming = outcome === 'CONFIRMED';
  const seats = confirming ? session.seats_taken : session.seats_taken - 1;
  const sessionConfirmed = confirming && session.status === 'PENDING';
  const sessionClosed = !confirming && seats === 0 && session.status === 'PENDING';
  const status = sessionConfirmed ? 'CONFIRMED' : sessionClosed ? outcome : session.status;
  const decided = sessionConfirmed || sessionClosed;
  const [updated] = await client.$queryRaw<{ version: number }[]>`
    UPDATE bookings
    SET seats_taken = ${seats}, status = ${status}::booking_status, version = version + 1,
        decided_at = CASE WHEN ${decided} THEN ${now} ELSE decided_at END,
        decided_by = CASE WHEN ${decided} THEN ${by} ELSE decided_by END,
        updated_at = ${now}
    WHERE id = ${bookingId}::uuid
    RETURNING version`;
  return {
    bookingId,
    hostId: session.host_id,
    attendeeId,
    version: updated?.version ?? session.version + 1,
    end: session.end_utc,
    sessionConfirmed,
    sessionClosed,
  };
}

/**
 * Phase 12 M2: the one way a request is decided — approved, declined or expired — by the API
 * (owner, link) or the worker (expiry job, sweep). Every transition is a conditional UPDATE on
 * `status = 'PENDING'`, so racing decisions have exactly one winner; the losers get null and
 * change nothing. Spends the request's approve/decline links and records the history. A decline
 * or expiry also writes its `booking.declined` outbox row (a group seat is released, and a
 * session nobody was confirmed in closes); an approval's side effects need fresh links, so the
 * caller writes those. Run it inside a transaction.
 */
export async function decideRequest(
  client: Client,
  target: RequestTarget,
  outcome: RequestOutcome,
  options: DecideOptions,
): Promise<DecidedRequest | null> {
  const decided =
    target.attendeeId === undefined
      ? await bookingDecision(client, target.bookingId, outcome, options)
      : await attendeeDecision(
          client,
          { bookingId: target.bookingId, attendeeId: target.attendeeId },
          outcome,
          options,
        );
  if (decided === null) return null;
  const { now, by, reason } = options;
  await client.bookingToken.updateMany({
    where: {
      bookingId: decided.bookingId,
      attendeeId: decided.attendeeId,
      purpose: { in: ['APPROVE', 'DECLINE'] },
      revokedAt: null,
    },
    data: { revokedAt: now },
  });
  const note = reason === null || reason === undefined || reason === '' ? {} : { reason };
  await client.bookingEvent.create({
    data: {
      bookingId: decided.bookingId,
      type: HISTORY[outcome],
      actor: by,
      detail: {
        ...(decided.attendeeId === null ? {} : { attendeeId: decided.attendeeId }),
        ...note,
      },
    },
  });
  if (outcome !== 'CONFIRMED') {
    await client.domainEvent.create({
      data: {
        type: 'booking.declined',
        aggregateId: decided.bookingId,
        payload: {
          bookingId: decided.bookingId,
          hostId: decided.hostId,
          version: decided.version,
          ...(decided.attendeeId === null ? {} : { attendeeId: decided.attendeeId }),
          reason: outcome,
          ...(note.reason === undefined ? {} : { message: note.reason }),
        },
      },
    });
  }
  return decided;
}

/** Phase 12 M2: requests past their expiry that are still PENDING (the sweep's work), oldest first. */
export async function overdueRequests(
  client: Client,
  now: Date,
  limit: number,
): Promise<RequestTarget[]> {
  const rows = await client.$queryRaw<{ booking_id: string; attendee_id: string | null }[]>`
    SELECT booking_id, attendee_id FROM (
      SELECT id AS booking_id, NULL::uuid AS attendee_id, approval_expires_at FROM bookings
      WHERE status = 'PENDING' AND seat_limit IS NULL AND approval_expires_at <= ${now}
      UNION ALL
      SELECT booking_id, id AS attendee_id, approval_expires_at FROM attendees
      WHERE status = 'PENDING' AND approval_expires_at <= ${now}
    ) overdue
    ORDER BY approval_expires_at
    LIMIT ${limit}`;
  return rows.map((row) => ({
    bookingId: row.booking_id,
    ...(row.attendee_id === null ? {} : { attendeeId: row.attendee_id }),
  }));
}
