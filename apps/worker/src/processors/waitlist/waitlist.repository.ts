import type { Prisma } from '@scheduler/db';
import { fromDbInstant, MINUTE_MS, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

/** An entry as its emails need it. */
export interface WaitlistEmailEntry {
  id: string;
  eventTypeId: string;
  ownerId: string;
  email: string;
  name: string;
  timeZone: string;
  durationMin: number;
  position: number;
  slotStart: EpochMs | null;
  dayLocal: string | null;
  offeredSlot: EpochMs | null;
  offerExpiresAt: EpochMs | null;
  title: string;
  hostName: string;
  username: string;
  eventSlug: string;
}

export interface OfferRequest {
  eventTypeId: string;
  slotStart: EpochMs;
  /** The owner's "offer now" for this entry (else the first one waiting). */
  entryId?: string | undefined;
  now: EpochMs;
  expiresAt: EpochMs;
  claimTokenHash: string;
}

const ACTIVE_BOOKING = ['CONFIRMED', 'PENDING'] as const;

const emailSelect = {
  id: true,
  eventTypeId: true,
  email: true,
  name: true,
  timeZone: true,
  durationMin: true,
  position: true,
  slotStartUtc: true,
  dayLocal: true,
  offeredSlotUtc: true,
  offerExpiresAt: true,
  eventType: {
    select: {
      ownerId: true,
      title: true,
      slug: true,
      owner: { select: { name: true, username: true } },
    },
  },
} as const satisfies Prisma.WaitlistEntrySelect;

type EmailRow = Prisma.WaitlistEntryGetPayload<{ select: typeof emailSelect }>;

const instantOrNull = (value: Date | null) => (value === null ? null : fromDbInstant(value));

const toEmailEntry = (row: EmailRow): WaitlistEmailEntry => ({
  id: row.id,
  eventTypeId: row.eventTypeId,
  ownerId: row.eventType.ownerId,
  email: row.email,
  name: row.name,
  timeZone: row.timeZone,
  durationMin: row.durationMin,
  position: row.position,
  slotStart: instantOrNull(row.slotStartUtc),
  dayLocal: row.dayLocal,
  offeredSlot: instantOrNull(row.offeredSlotUtc),
  offerExpiresAt: instantOrNull(row.offerExpiresAt),
  title: row.eventType.title,
  hostName: row.eventType.owner.name,
  username: row.eventType.owner.username,
  eventSlug: row.eventType.slug,
});

/** Is the time free for one more person right now (under the host lock)? */
async function hasRoom(
  tx: Prisma.TransactionClient,
  event: { id: string; ownerId: string; seatLimit: number | null },
  range: { start: EpochMs; end: EpochMs },
  now: EpochMs,
): Promise<boolean> {
  const overlapping = await tx.booking.findMany({
    where: {
      hosts: { some: { userId: event.ownerId } },
      status: { in: [...ACTIVE_BOOKING] },
      startUtc: { lt: toDbInstant(range.end) },
      endUtc: { gt: toDbInstant(range.start) },
    },
    select: { eventTypeId: true, startUtc: true, seatLimit: true, seatsTaken: true },
  });
  const offeredSeats = await tx.waitlistEntry.count({
    where: {
      eventTypeId: event.id,
      status: 'OFFERED',
      offeredSlotUtc: toDbInstant(range.start),
      offerExpiresAt: { gt: toDbInstant(now) },
    },
  });
  if (event.seatLimit !== null) {
    // A group time: its own session (if any) with a seat not taken nor offered, nothing else.
    const session = overlapping.find(
      (booking) =>
        booking.eventTypeId === event.id &&
        booking.seatLimit !== null &&
        fromDbInstant(booking.startUtc) === range.start,
    );
    if (overlapping.some((booking) => booking !== session)) return false;
    const taken = (session?.seatsTaken ?? 0) + offeredSeats;
    return taken < (session?.seatLimit ?? event.seatLimit);
  }
  if (overlapping.length > 0 || offeredSeats > 0) return false;
  const held = await tx.slotHold.count({
    where: {
      ownerId: event.ownerId,
      releasedAt: null,
      expiresAt: { gt: toDbInstant(now) },
      startUtc: { lt: toDbInstant(range.end) },
      endUtc: { gt: toDbInstant(range.start) },
    },
  });
  return held === 0;
}

/** Phase 13 M6: the worker's only Prisma caller for waitlist entries. */
export function createWaitlistJobsRepository(prisma: Database) {
  return {
    /**
     * Offers `slotStart` to the next one waiting — under the owner's booking lock, so it races
     * neither bookings nor other offers. The first `WAITING` entry for that exact time, else for
     * its day (in the joiner's zone), by place in line (`SKIP LOCKED`: concurrent offers never
     * take the same one). A one-on-one offer holds the time (WAITLIST); a group offer's seat is
     * counted as taken. Null: nobody waits, or the time is not free (any more).
     */
    async offerNext(request: OfferRequest): Promise<WaitlistEmailEntry | null> {
      if (request.slotStart <= request.now) return null;
      return prisma.$transaction(async (tx) => {
        const event = await tx.eventType.findFirst({
          where: { id: request.eventTypeId, deletedAt: null, active: true },
          select: {
            id: true,
            ownerId: true,
            kind: true,
            settings: { select: { waitlistEnabled: true, seatLimit: true } },
          },
        });
        if (event?.settings?.waitlistEnabled !== true) return null;
        if (event.kind !== 'ONE_ON_ONE' && event.kind !== 'GROUP') return null;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('booking:' || ${event.ownerId}))`;
        const at = toDbInstant(request.slotStart);
        const [candidate] =
          request.entryId === undefined
            ? await tx.$queryRaw<{ id: string; durationMin: number }[]>`
                SELECT id, duration_min AS "durationMin" FROM waitlist_entries
                WHERE event_type_id = ${event.id}::uuid AND status = 'WAITING'
                  AND (slot_start_utc = ${at}
                       OR day_local = to_char(${at}::timestamptz AT TIME ZONE time_zone, 'YYYY-MM-DD'))
                ORDER BY (target_type = 'SLOT') DESC, position, created_at
                LIMIT 1 FOR UPDATE SKIP LOCKED`
            : await tx.$queryRaw<{ id: string; durationMin: number }[]>`
                SELECT id, duration_min AS "durationMin" FROM waitlist_entries
                WHERE id = ${request.entryId}::uuid AND event_type_id = ${event.id}::uuid
                  AND status = 'WAITING'
                FOR UPDATE`;
        if (candidate === undefined) return null;
        const range = {
          start: request.slotStart,
          end: request.slotStart + candidate.durationMin * MINUTE_MS,
        };
        const seatLimit = event.settings.seatLimit;
        if (
          !(await hasRoom(
            tx,
            { id: event.id, ownerId: event.ownerId, seatLimit },
            range,
            request.now,
          ))
        )
          return null;
        if (seatLimit === null) {
          await tx.slotHold.create({
            data: {
              ownerId: event.ownerId,
              source: 'WAITLIST',
              sourceId: candidate.id,
              startUtc: toDbInstant(range.start),
              endUtc: toDbInstant(range.end),
              expiresAt: toDbInstant(request.expiresAt),
              createdAt: toDbInstant(request.now),
            },
          });
        }
        const row = await tx.waitlistEntry.update({
          where: { id: candidate.id },
          data: {
            status: 'OFFERED',
            claimTokenHash: request.claimTokenHash,
            offeredSlotUtc: at,
            offeredAt: toDbInstant(request.now),
            offerExpiresAt: toDbInstant(request.expiresAt),
          },
          select: emailSelect,
        });
        return toEmailEntry(row);
      });
    },

    /**
     * Ends an offer whose window passed (idempotent: anything else is left alone) and releases
     * its hold. Returns the entry (for its email and the next offer), or null.
     */
    async expire(entryId: string, now: EpochMs): Promise<WaitlistEmailEntry | null> {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.waitlistEntry.updateMany({
          where: { id: entryId, status: 'OFFERED', offerExpiresAt: { lte: toDbInstant(now) } },
          data: {
            status: 'EXPIRED',
            claimTokenHash: null,
            endedBy: 'system',
            endedAt: toDbInstant(now),
          },
        });
        if (count === 0) return null;
        await tx.slotHold.updateMany({
          where: { source: 'WAITLIST', sourceId: entryId, releasedAt: null },
          data: { releasedAt: toDbInstant(now) },
        });
        const row = await tx.waitlistEntry.findUnique({
          where: { id: entryId },
          select: emailSelect,
        });
        return row === null ? null : toEmailEntry(row);
      });
    },

    /** Offers whose window passed without their expiry job (Redis lost it), oldest first. */
    async overdue(now: EpochMs, limit: number): Promise<string[]> {
      const rows = await prisma.waitlistEntry.findMany({
        where: { status: 'OFFERED', offerExpiresAt: { lte: toDbInstant(now) } },
        orderBy: { offerExpiresAt: 'asc' },
        take: limit,
        select: { id: true },
      });
      return rows.map((row) => row.id);
    },

    /** One entry for its "joined" email (null: gone). */
    async find(entryId: string): Promise<WaitlistEmailEntry | null> {
      const row = await prisma.waitlistEntry.findUnique({
        where: { id: entryId },
        select: emailSelect,
      });
      return row === null ? null : toEmailEntry(row);
    },
  };
}

export type WaitlistJobsRepository = ReturnType<typeof createWaitlistJobsRepository>;
