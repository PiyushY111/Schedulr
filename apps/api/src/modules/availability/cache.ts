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
  /**
   * `hostIds` (Phase 13 collective events): the entry is keyed by every host's version, so a
   * change to any host's availability orphans it. Omitted: the owner's version alone.
   */
  lookup(
    parts: Omit<SlotsCacheKeyParts, 'version'>,
    hostIds?: readonly string[],
  ): Promise<SlotsCacheLookup>;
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
    async lookup(parts, hostIds = [parts.ownerId]) {
      try {
        const versions = await Promise.all(hostIds.map((id) => getAvailabilityVersion(redis, id)));
        const version = versions.length === 1 ? (versions[0] ?? 0) : versions.join('.');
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
