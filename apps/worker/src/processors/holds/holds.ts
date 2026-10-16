import type { Clock } from '../../lib/clock';

const DAY_MS = 86_400_000;

export interface HoldJobsRepository {
  /** Deletes holds released or expired before `cutoff` (epoch ms); returns how many. */
  purgeEndedBefore: (cutoff: number) => Promise<number>;
}

export interface HoldJobsDeps {
  repository: HoldJobsRepository;
  /** `invalidateAvailability` for the owner; resolves to the new cache version. */
  invalidate: (ownerId: string) => Promise<number>;
  clock: Clock;
  logger: { info(obj: object, msg: string): void };
}

/**
 * Phase 11 M1 maintenance jobs for durable holds. A hold stops counting at `expiresAt` by itself
 * (the slots and booking queries compare with the clock); `hold-expire` only refreshes the owner's
 * cached slots so the time shows again at once, and `purge-slot-holds` keeps the table small.
 */
export function createHoldJobs({ repository, invalidate, clock, logger }: HoldJobsDeps) {
  return {
    async expire({ holdId, ownerId }: { holdId: string; ownerId: string }) {
      const version = await invalidate(ownerId);
      return { holdId, ownerId, version };
    },

    async purge(olderThanDays: number) {
      const purgedCount = await repository.purgeEndedBefore(clock.now() - olderThanDays * DAY_MS);
      logger.info({ purgedCount, olderThanDays }, 'Purged ended slot holds');
      return { purgedCount };
    },
  };
}

export type HoldJobs = ReturnType<typeof createHoldJobs>;
