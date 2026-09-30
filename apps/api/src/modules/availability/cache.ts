import type { Redis } from 'ioredis';

import { getAvailabilityVersion, slotsCacheKey } from '@scheduler/cache';
import type { SlotsCacheKeyParts } from '@scheduler/cache';
import { slotsResponseSchema } from '@scheduler/shared';
import type { SlotsResponse } from '@scheduler/shared';

import type { Logger } from '../../lib/logger';

export interface SlotsCacheLookup {
  /** Null when Redis could not be read: then nothing is stored either. */
  key: string | null;
  value: SlotsResponse | null;
}

export interface SlotsCache {
  lookup(parts: Omit<SlotsCacheKeyParts, 'version'>): Promise<SlotsCacheLookup>;
  store(key: string, value: SlotsResponse): Promise<void>;
}

/**
 * Read-through cache for public slots, versioned per owner (see @scheduler/cache). A Redis
 * failure never fails the request: it is logged and the slots are computed.
 */
export function createSlotsCache(
  redis: Pick<Redis, 'get' | 'set'>,
  ttlSec: number,
  logger: Logger,
): SlotsCache {
  return {
    async lookup(parts) {
      try {
        const version = await getAvailabilityVersion(redis, parts.ownerId);
        const key = slotsCacheKey({ ...parts, version });
        const cached = await redis.get(key);
        const parsed = cached === null ? null : slotsResponseSchema.safeParse(JSON.parse(cached));
        return { key, value: parsed?.success ? parsed.data : null };
      } catch (error) {
        logger.warn({ err: error, ownerId: parts.ownerId }, 'Slots cache read failed');
        return { key: null, value: null };
      }
    },

    async store(key, value) {
      try {
        await redis.set(key, JSON.stringify(value), 'EX', ttlSec);
      } catch (error) {
        logger.warn({ err: error }, 'Slots cache write failed');
      }
    },
  };
}
