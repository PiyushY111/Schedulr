import type { Prisma, WaitlistStatus, WaitlistTarget } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';
import { dbConstraintOf, translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

/** One active entry per person and target (raw partial unique index). */
export const ONE_ACTIVE_PER_EMAIL = 'waitlist_entries_one_active_per_email';

/** The person already waits for this time (the index decided, under a race). */
export class AlreadyWaitingError extends Error {
  constructor(options?: ErrorOptions) {
    super('Already on this waitlist', options);
    this.name = 'AlreadyWaitingError';
  }
}

const ACTIVE: WaitlistStatus[] = ['WAITING', 'OFFERED'];

export interface WaitlistEntryRecord {
  id: string;
  eventTypeId: string;
  ownerId: string;
  targetType: WaitlistTarget;
  slotStart: EpochMs | null;
  dayLocal: string | null;
  targetKey: string;
  durationMin: number;
  timeZone: string;
  email: string;
  name: string;
  position: number;
  status: WaitlistStatus;
  offeredSlot: EpochMs | null;
  offerExpiresAt: EpochMs | null;
  createdAt: EpochMs;
  /** The event, for the pages: its owner's username and its slug and title. */
  username: string;
  eventSlug: string;
  title: string;
  hostName: string;
}

export interface NewEntry {
  eventTypeId: string;
  targetType: WaitlistTarget;
  slotStart: EpochMs | null;
  dayLocal: string | null;
  targetKey: string;
  durationMin: number;
  timeZone: string;
  email: string;
  name: string;
  leaveTokenHash: string;
}

const entrySelect = {
  id: true,
  eventTypeId: true,
  targetType: true,
  slotStartUtc: true,
  dayLocal: true,
  targetKey: true,
  durationMin: true,
  timeZone: true,
  email: true,
  name: true,
  position: true,
  status: true,
  offeredSlotUtc: true,
  offerExpiresAt: true,
  createdAt: true,
  eventType: {
    select: {
      ownerId: true,
      slug: true,
      title: true,
      owner: { select: { username: true, name: true } },
    },
  },
} as const satisfies Prisma.WaitlistEntrySelect;

type EntryRow = Prisma.WaitlistEntryGetPayload<{ select: typeof entrySelect }>;

const instantOrNull = (value: Date | null) => (value === null ? null : fromDbInstant(value));

const toEntry = (row: EntryRow): WaitlistEntryRecord => ({
  id: row.id,
  eventTypeId: row.eventTypeId,
  ownerId: row.eventType.ownerId,
  targetType: row.targetType,
  slotStart: instantOrNull(row.slotStartUtc),
  dayLocal: row.dayLocal,
  targetKey: row.targetKey,
  durationMin: row.durationMin,
  timeZone: row.timeZone,
  email: row.email,
  name: row.name,
  position: row.position,
  status: row.status,
  offeredSlot: instantOrNull(row.offeredSlotUtc),
  offerExpiresAt: instantOrNull(row.offerExpiresAt),
  createdAt: fromDbInstant(row.createdAt),
  username: row.eventType.owner.username,
  eventSlug: row.eventType.slug,
  title: row.eventType.title,
  hostName: row.eventType.owner.name,
});

/** What ending an entry did: whether it held an offer (then its time goes to the next). */
export interface EndedEntry {
  entry: WaitlistEntryRecord;
  wasOffered: boolean;
}

/** Phase 13 M6: the only Prisma caller for waitlist entries. */
export function createWaitlistRepository(prisma: Database, logger?: Logger) {
  /** Ends a live entry (LEFT), releasing an offer's hold in the same transaction. */
  async function end(
    where: Prisma.WaitlistEntryWhereInput,
    { by, now }: { by: 'invitee' | 'owner' | 'system'; now: EpochMs },
  ): Promise<EndedEntry | null> {
    return prisma.$transaction(async (tx) => {
      const row = await tx.waitlistEntry.findFirst({ where, select: entrySelect });
      if (row === null) return null;
      const { count } = await tx.waitlistEntry.updateMany({
        where: { id: row.id, status: { in: ACTIVE } },
        data: {
          status: 'LEFT',
          endedBy: by,
          endedAt: toDbInstant(now),
          claimTokenHash: null,
        },
      });
      if (count === 0) return { entry: toEntry(row), wasOffered: false };
      await tx.slotHold.updateMany({
        where: { source: 'WAITLIST', sourceId: row.id, releasedAt: null },
        data: { releasedAt: toDbInstant(now) },
      });
      return { entry: { ...toEntry(row), status: 'LEFT' }, wasOffered: row.status === 'OFFERED' };
    });
  }

  return {
    /**
     * Joins the line for one target, under its advisory lock: positions are `max + 1` and the
     * per-target cap counts live entries. `full` refuses (the caller words it).
     */
    async join(
      entry: NewEntry,
      maxEntries: number,
    ): Promise<{ id: string; position: number; ahead: number } | 'full'> {
      try {
        return await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('waitlist:' || ${entry.eventTypeId} || ':' || ${entry.targetKey}))`;
          const live = { eventTypeId: entry.eventTypeId, targetKey: entry.targetKey };
          const ahead = await tx.waitlistEntry.count({
            where: { ...live, status: { in: ACTIVE } },
          });
          if (ahead >= maxEntries) return 'full' as const;
          const last = await tx.waitlistEntry.aggregate({
            where: live,
            _max: { position: true },
          });
          const position = (last._max.position ?? 0) + 1;
          const created = await tx.waitlistEntry.create({
            data: {
              eventTypeId: entry.eventTypeId,
              targetType: entry.targetType,
              slotStartUtc: entry.slotStart === null ? null : toDbInstant(entry.slotStart),
              dayLocal: entry.dayLocal,
              targetKey: entry.targetKey,
              durationMin: entry.durationMin,
              timeZone: entry.timeZone,
              email: entry.email,
              name: entry.name,
              position,
              leaveTokenHash: entry.leaveTokenHash,
            },
            select: { id: true },
          });
          return { id: created.id, position, ahead };
        });
      } catch (error) {
        const translated = translateDbError(error, logger);
        if (dbConstraintOf(translated) === ONE_ACTIVE_PER_EMAIL)
          throw new AlreadyWaitingError({ cause: error });
        throw translated;
      }
    },

    /** Is this person already waiting for this target? (Checked before the insert, for words.) */
    async isWaiting(eventTypeId: string, targetKey: string, email: string): Promise<boolean> {
      return (
        (await prisma.waitlistEntry.count({
          where: { eventTypeId, targetKey, email, status: { in: ACTIVE } },
        })) > 0
      );
    },

    async findByLeaveHash(tokenHash: string): Promise<WaitlistEntryRecord | null> {
      const row = await prisma.waitlistEntry.findUnique({
        where: { leaveTokenHash: tokenHash },
        select: entrySelect,
      });
      return row === null ? null : toEntry(row);
    },

    async findByClaimHash(tokenHash: string): Promise<WaitlistEntryRecord | null> {
      const row = await prisma.waitlistEntry.findUnique({
        where: { claimTokenHash: tokenHash },
        select: entrySelect,
      });
      return row === null ? null : toEntry(row);
    },

    /** Leave by the link: the entry (any status) and whether an offer was let go. */
    leaveByToken: (tokenHash: string, now: EpochMs) =>
      end({ leaveTokenHash: tokenHash }, { by: 'invitee', now }),

    /** The owner takes someone off their event's waitlist. */
    removeOwned: (ownerId: string, entryId: string, now: EpochMs) =>
      end({ id: entryId, eventType: { ownerId } }, { by: 'owner', now }),

    /** One of the owner's entries (any status), or null. */
    async findOwned(ownerId: string, entryId: string): Promise<WaitlistEntryRecord | null> {
      const row = await prisma.waitlistEntry.findFirst({
        where: { id: entryId, eventType: { ownerId } },
        select: entrySelect,
      });
      return row === null ? null : toEntry(row);
    },

    /** The owner's event's entries: live ones first by target and place, then the latest ended. */
    async listOwned(ownerId: string, eventTypeId: string, limit: number) {
      const rows = await prisma.waitlistEntry.findMany({
        where: { eventTypeId, eventType: { ownerId } },
        orderBy: [{ slotStartUtc: 'asc' }, { dayLocal: 'asc' }, { position: 'asc' }],
        take: limit,
        select: entrySelect,
      });
      return rows.map(toEntry);
    },

    /**
     * The event is gone: every live entry is let go and offers release their holds. Returns
     * how many entries ended.
     */
    async endForEvent(eventTypeId: string, now: EpochMs): Promise<number> {
      return prisma.$transaction(async (tx) => {
        const live = await tx.waitlistEntry.findMany({
          where: { eventTypeId, status: { in: ACTIVE } },
          select: { id: true },
        });
        if (live.length === 0) return 0;
        const ids = live.map((row) => row.id);
        await tx.slotHold.updateMany({
          where: { source: 'WAITLIST', sourceId: { in: ids }, releasedAt: null },
          data: { releasedAt: toDbInstant(now) },
        });
        await tx.waitlistEntry.updateMany({
          where: { id: { in: ids } },
          data: {
            status: 'LEFT',
            endedBy: 'system',
            endedAt: toDbInstant(now),
            claimTokenHash: null,
          },
        });
        return ids.length;
      });
    },
  };
}

export type WaitlistRepository = ReturnType<typeof createWaitlistRepository>;

/** Phase 13 M6: inside the booking transaction — the offer a claim uses up. */
export function createWaitlistTx(tx: Prisma.TransactionClient) {
  return {
    /**
     * The one atomic step that makes an offer book once: `OFFERED` and unexpired at `now` →
     * `CLAIMED` with the booking. False when it was not (claimed, expired, left, removed).
     */
    async claim(entryId: string, bookingId: string, now: EpochMs): Promise<boolean> {
      const { count } = await tx.waitlistEntry.updateMany({
        where: { id: entryId, status: 'OFFERED', offerExpiresAt: { gt: toDbInstant(now) } },
        data: {
          status: 'CLAIMED',
          claimedBookingId: bookingId,
          claimTokenHash: null,
          endedAt: toDbInstant(now),
        },
      });
      return count > 0;
    },

    /**
     * Locks the entry until commit and says whether its offer is live at `now`: a second claim
     * of the same link waits here, then finds it claimed (410, never "this time is taken").
     */
    async lockLive(entryId: string, now: EpochMs): Promise<boolean> {
      const rows = await tx.$queryRaw<{ live: boolean }[]>`
        SELECT (status = 'OFFERED' AND offer_expires_at > ${toDbInstant(now)}) AS live
        FROM waitlist_entries WHERE id = ${entryId}::uuid FOR UPDATE`;
      return rows[0]?.live === true;
    },

    /** Live offers of seats in the event's session at `start` (all but `except`'s). */
    async offeredSeats(
      eventTypeId: string,
      start: EpochMs,
      now: EpochMs,
      except?: string,
    ): Promise<number> {
      return tx.waitlistEntry.count({
        where: {
          eventTypeId,
          status: 'OFFERED',
          offeredSlotUtc: toDbInstant(start),
          offerExpiresAt: { gt: toDbInstant(now) },
          ...(except === undefined ? {} : { id: { not: except } }),
        },
      });
    },
  };
}

export type WaitlistTx = ReturnType<typeof createWaitlistTx>;
