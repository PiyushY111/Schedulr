import type { Redis } from 'ioredis';

import { availabilityVersionKey } from './keys';

export async function getAvailabilityVersion(
  redis: Pick<Redis, 'get'>,
  ownerId: string,
): Promise<number> {
  return Number((await redis.get(availabilityVersionKey(ownerId))) ?? 0);
}

/**
 * Makes every cached slots entry of `ownerId` unreachable by bumping the version (old entries
 * expire through their TTL). Returns the new version.
 */
export function invalidateAvailability(
  redis: Pick<Redis, 'incr'>,
  ownerId: string,
): Promise<number> {
  return redis.incr(availabilityVersionKey(ownerId));
}
