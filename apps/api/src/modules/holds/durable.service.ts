import { MINUTE_MS, pad } from '@scheduler/scheduling';
import type { EpochMs, Interval } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { AppError, RateLimitError, ValidationError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { AvailabilityInvalidator } from '../availability/invalidation';

import { HoldOverlapError } from './durable.repository';
import type { DurableHold, DurableHoldRepository, HoldRef, HoldSource } from './durable.repository';

/** One range a source wants reserved until `expiresAt`. */
export interface HoldRequest extends HoldRef {
  range: Interval;
  expiresAt: EpochMs;
}

export interface DurableHoldServiceDeps {
  holds: Pick<
    DurableHoldRepository,
    'withHostLock' | 'activeFor' | 'release' | 'releaseBySource' | 'extendBySource'
  >;
  clock: Clock;
  onAvailabilityChange: AvailabilityInvalidator;
  /** Queues `hold-expire` at `expiresAt` (a cache bump; activity never depends on it). */
  scheduleExpiry: (hold: {
    holdId: string;
    ownerId: string;
    expiresAt: EpochMs;
  }) => Promise<unknown>;
  logger: Pick<Logger, 'warn'>;
}

/**
 * Live holds one owner may keep (Phase 11 M7). Polls hold at most 10 times and snippets 5, so
 * this is far above normal use; it stops a runaway script from hiding the whole calendar.
 */
export const MAX_ACTIVE_HOLDS_PER_OWNER = 200;

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

const alreadyBooked = () => new AppError(ErrorCode.SLOT_TAKEN, 409, 'This time is already booked');
const alreadyHeld = () => new AppError(ErrorCode.SLOT_HELD, 409, 'This time is already held');
const tooManyHolds = () =>
  new RateLimitError('Too many times are held. Release some before holding more.');

function assertRequests(requests: readonly HoldRequest[], now: EpochMs): void {
  if (requests.length === 0) throw new ValidationError('Nothing to hold');
  for (const { range, expiresAt } of requests) {
    if (range.end <= range.start) throw new ValidationError('A hold needs a time range');
    if (expiresAt <= now) throw new ValidationError('A hold must expire in the future');
  }
  const sorted = [...requests].sort((a, b) => a.range.start - b.range.start);
  const clash = sorted.some((item, i) => {
    const previous = sorted[i - 1];
    return previous !== undefined && overlaps(previous.range, item.range);
  });
  if (clash) throw new ValidationError('Held ranges must not overlap');
}

/** The span covering every request: one query each for bookings and holds. */
const spanOf = (requests: readonly HoldRequest[]): Interval => ({
  start: Math.min(...requests.map((item) => item.range.start)),
  end: Math.max(...requests.map((item) => item.range.end)),
});

/**
 * Phase 11 M1 durable (tentative) holds: a poll's options until its deadline, a snippet's slots up
 * to 24 h. They hide the time from everyone else's slots and block bookings over it (the booking
 * transaction checks them under the same per-host lock), unless a booking consumes its own hold
 * or the owner overrides (D7). Phase 6 soft holds (Redis, per browser session) stay separate.
 */
export function createDurableHoldService(deps: DurableHoldServiceDeps) {
  const { holds, clock, onAvailabilityChange, logger } = deps;

  async function scheduleExpiry(hold: DurableHold) {
    try {
      await deps.scheduleExpiry({
        holdId: hold.id,
        ownerId: hold.ownerId,
        expiresAt: hold.expiresAt,
      });
    } catch (error) {
      // Only the cache bump at expiry is lost: the hold stops counting at expiresAt anyway.
      logger.warn({ err: error, holdId: hold.id }, 'Could not schedule a hold expiry');
    }
  }

  return {
    /**
     * Reserves every range, all or nothing. Under the per-host lock (the key bookings take), each
     * range must be clear of the owner's active bookings (with their buffers) and of any other
     * active hold: otherwise 409 SLOT_TAKEN / SLOT_HELD.
     */
    async create(ownerId: string, requests: readonly HoldRequest[]): Promise<DurableHold[]> {
      const now = clock.now();
      assertRequests(requests, now);
      const span = spanOf(requests);
      let created: DurableHold[];
      try {
        created = await holds.withHostLock(ownerId, async (tx) => {
          const [bookings, active, live] = await Promise.all([
            tx.slots.findActiveBookings(ownerId, span),
            tx.holds.activeFor(ownerId, span, now),
            tx.holds.countActive(ownerId, now),
          ]);
          if (live + requests.length > MAX_ACTIVE_HOLDS_PER_OWNER) throw tooManyHolds();
          const booked = bookings.map((b) =>
            pad(b, b.bufferBeforeMin * MINUTE_MS, b.bufferAfterMin * MINUTE_MS),
          );
          for (const { range } of requests) {
            if (booked.some((busy) => overlaps(busy, range))) throw alreadyBooked();
            if (active.some((hold) => overlaps(hold, range))) throw alreadyHeld();
          }
          const inserted: DurableHold[] = [];
          for (const { range, expiresAt, ...ref } of requests) {
            inserted.push(
              await tx.holds.insert({ ownerId, ...ref, range, expiresAt, createdAt: now }),
            );
          }
          return inserted;
        });
      } catch (error) {
        if (error instanceof HoldOverlapError) throw alreadyHeld();
        throw error;
      }
      await onAvailabilityChange(ownerId);
      await Promise.all(created.map(scheduleExpiry));
      return created;
    },

    /** @returns false when the hold was not live (unknown, other owner, released, expired). */
    async release(ownerId: string, holdId: string): Promise<boolean> {
      const released = await holds.release(ownerId, holdId, clock.now());
      if (released) await onAvailabilityChange(ownerId);
      return released;
    },

    /** Every live hold of a source (a poll closing, a snippet booked: D8). */
    async releaseBySource(ownerId: string, source: HoldSource, sourceId: string): Promise<number> {
      const count = await holds.releaseBySource(ownerId, source, sourceId, clock.now());
      if (count > 0) await onAvailabilityChange(ownerId);
      return count;
    },

    /**
     * A source keeps its holds longer (a poll's extended deadline). Activity is decided by
     * `expiresAt`, so nothing else needs to move; the expiry job only bumps the cache later.
     */
    async extendBySource(
      ownerId: string,
      source: HoldSource,
      sourceId: string,
      expiresAt: EpochMs,
    ): Promise<number> {
      const count = await holds.extendBySource(ownerId, source, sourceId, expiresAt, clock.now());
      if (count > 0) await onAvailabilityChange(ownerId);
      return count;
    },

    activeFor: (ownerId: string, range: Interval): Promise<DurableHold[]> =>
      holds.activeFor(ownerId, range, clock.now()),
  };
}

export type DurableHoldService = ReturnType<typeof createDurableHoldService>;
