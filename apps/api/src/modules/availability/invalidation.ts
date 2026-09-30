import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';

import type { Logger } from '../../lib/logger';

/** Called after any write that changes what an owner can be booked for. */
export type AvailabilityInvalidator = (ownerId: string) => Promise<void>;

export const noInvalidation: AvailabilityInvalidator = () => Promise.resolve();

/**
 * A failed bump is logged, not thrown: the write already succeeded, and the cached slots expire
 * within SLOTS_CACHE_TTL_SEC anyway.
 */
export function createAvailabilityInvalidator(
  redis: Pick<Redis, 'incr'>,
  logger: Logger,
): AvailabilityInvalidator {
  return async (ownerId) => {
    try {
      await invalidateAvailability(redis, ownerId);
    } catch (error) {
      logger.warn({ err: error, ownerId }, 'Could not invalidate cached slots');
    }
  };
}
