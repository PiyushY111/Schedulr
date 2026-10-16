import type { HoldSource, Prisma } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs, Interval } from '@scheduler/scheduling';

import { lockHost } from '../../lib/db';
import type { Database } from '../../lib/db';
import { dbConstraintOf, translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';
import { createSlotsRepository } from '../availability/repository';
import type { SlotsRepository } from '../availability/repository';

export type { HoldSource };

/** The raw exclusion constraint: one source never holds the same time twice while live. */
export const HOLD_OVERLAP_CONSTRAINT = 'slot_hold_no_overlap_per_source';

/** Who a hold reserves time for: a poll option, a snippet slot (Phase 13: a waitlist offer). */
export interface HoldRef {
  source: HoldSource;
  sourceId: string;
  /** pollOptionId / snippet slot index; null when the source holds one range only. */
  optionRef: string | null;
}

export interface DurableHold extends HoldRef {
  id: string;
  ownerId: string;
  start: EpochMs;
  end: EpochMs;
  expiresAt: EpochMs;
  releasedAt: EpochMs | null;
}

export interface NewDurableHold extends HoldRef {
  ownerId: string;
  range: Interval;
  expiresAt: EpochMs;
  /**
   * From the app clock, never the DB default: releases stamp `releasedAt` from the same clock, and
   * `slot_holds_released_after_created` would reject a release if the two clocks disagreed.
   */
  createdAt: EpochMs;
}

/** The source already holds overlapping time (the exclusion constraint decided). */
export class HoldOverlapError extends Error {
  constructor(options?: ErrorOptions) {
    super('The source already holds overlapping time', options);
    this.name = 'HoldOverlapError';
  }
}

/** Reads and writes of `slot_holds`, on the client or inside a transaction. */
export interface DurableHoldStore {
  /** @throws HoldOverlapError */
  insert(hold: NewDurableHold): Promise<DurableHold>;
  /**
   * Active holds (`releasedAt IS NULL AND expiresAt > now`) of the owner overlapping `range`.
   * Activity is decided here, from `now`: never by whether the expiry job has run.
   */
  activeFor(ownerId: string, range: Interval, now: EpochMs): Promise<DurableHold[]>;
  /** How many live holds the owner has, at any time (the per-owner cap). */
  countActive(ownerId: string, now: EpochMs): Promise<number>;
  /** The source's live hold for `optionRef` (the one a booking consumes), or null. */
  findActive(ownerId: string, ref: HoldRef, now: EpochMs): Promise<DurableHold | null>;
  /** @returns whether a live hold was released (false: unknown, other owner, already gone). */
  release(ownerId: string, holdId: string, now: EpochMs): Promise<boolean>;
  /** Moves the expiry of every live hold of a source (a poll's later deadline); returns how many. */
  extendBySource(
    ownerId: string,
    source: HoldSource,
    sourceId: string,
    expiresAt: EpochMs,
    now: EpochMs,
  ): Promise<number>;
  /** Releases every live hold of a source; returns how many. */
  releaseBySource(
    ownerId: string,
    source: HoldSource,
    sourceId: string,
    now: EpochMs,
  ): Promise<number>;
}

/** Inside the per-host lock: bookings to check against, and the holds themselves. */
export interface HoldTx {
  slots: Pick<SlotsRepository, 'findActiveBookings'>;
  holds: DurableHoldStore;
}

const HOLD_SELECT = {
  id: true,
  ownerId: true,
  source: true,
  sourceId: true,
  optionRef: true,
  startUtc: true,
  endUtc: true,
  expiresAt: true,
  releasedAt: true,
} as const satisfies Prisma.SlotHoldSelect;

type HoldRow = Prisma.SlotHoldGetPayload<{ select: typeof HOLD_SELECT }>;

const toHold = (row: HoldRow): DurableHold => ({
  id: row.id,
  ownerId: row.ownerId,
  source: row.source,
  sourceId: row.sourceId,
  optionRef: row.optionRef,
  start: fromDbInstant(row.startUtc),
  end: fromDbInstant(row.endUtc),
  expiresAt: fromDbInstant(row.expiresAt),
  releasedAt: row.releasedAt === null ? null : fromDbInstant(row.releasedAt),
});

const live = (now: EpochMs) => ({ releasedAt: null, expiresAt: { gt: toDbInstant(now) } });

function translateHoldWriteError(error: unknown, logger?: Logger): unknown {
  const translated = translateDbError(error, logger);
  return dbConstraintOf(translated) === HOLD_OVERLAP_CONSTRAINT
    ? new HoldOverlapError({ cause: error })
    : translated;
}

/** Works on the client or a transaction (the booking transaction consumes holds on its own). */
export function createDurableHoldStore(
  prisma: Database | Prisma.TransactionClient,
  logger?: Logger,
): DurableHoldStore {
  return {
    async insert({ ownerId, source, sourceId, optionRef, range, expiresAt, createdAt }) {
      try {
        const row = await prisma.slotHold.create({
          data: {
            ownerId,
            source,
            sourceId,
            optionRef,
            startUtc: toDbInstant(range.start),
            endUtc: toDbInstant(range.end),
            expiresAt: toDbInstant(expiresAt),
            createdAt: toDbInstant(createdAt),
          },
          select: HOLD_SELECT,
        });
        return toHold(row);
      } catch (error) {
        throw translateHoldWriteError(error, logger);
      }
    },

    async activeFor(ownerId, range, now) {
      const rows = await prisma.slotHold.findMany({
        where: {
          ownerId,
          ...live(now),
          startUtc: { lt: toDbInstant(range.end) },
          endUtc: { gt: toDbInstant(range.start) },
        },
        select: HOLD_SELECT,
        orderBy: { startUtc: 'asc' },
      });
      return rows.map(toHold);
    },

    countActive: (ownerId, now) => prisma.slotHold.count({ where: { ownerId, ...live(now) } }),

    async findActive(ownerId, { source, sourceId, optionRef }, now) {
      const row = await prisma.slotHold.findFirst({
        where: { ownerId, source, sourceId, optionRef, ...live(now) },
        select: HOLD_SELECT,
      });
      return row === null ? null : toHold(row);
    },

    async release(ownerId, holdId, now) {
      const { count } = await prisma.slotHold.updateMany({
        where: { id: holdId, ownerId, ...live(now) },
        data: { releasedAt: toDbInstant(now) },
      });
      return count > 0;
    },

    async extendBySource(ownerId, source, sourceId, expiresAt, now) {
      const { count } = await prisma.slotHold.updateMany({
        where: { ownerId, source, sourceId, ...live(now) },
        data: { expiresAt: toDbInstant(expiresAt) },
      });
      return count;
    },

    async releaseBySource(ownerId, source, sourceId, now) {
      const { count } = await prisma.slotHold.updateMany({
        where: { ownerId, source, sourceId, ...live(now) },
        data: { releasedAt: toDbInstant(now) },
      });
      return count;
    },
  };
}

const TX_TIMEOUT_MS = 10_000;

/** The only Prisma caller for durable holds (Phase 11 M1). */
export function createDurableHoldRepository(prisma: Database, logger?: Logger) {
  return {
    ...createDurableHoldStore(prisma, logger),

    /**
     * Runs `work` in one transaction holding the per-host booking lock (the same key bookings
     * take), so a hold being created and a booking of the same time serialise.
     */
    async withHostLock<T>(hostId: string, work: (tx: HoldTx) => Promise<T>): Promise<T> {
      return prisma.$transaction(
        async (tx) => {
          await lockHost(tx, hostId);
          return work({
            slots: createSlotsRepository(tx),
            holds: createDurableHoldStore(tx, logger),
          });
        },
        { timeout: TX_TIMEOUT_MS },
      );
    },
  };
}

export type DurableHoldRepository = ReturnType<typeof createDurableHoldRepository>;
