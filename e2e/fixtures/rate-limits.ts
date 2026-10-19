import { Redis } from 'ioredis';

import { E2E } from '../env.ts';

/**
 * Every invitee in the suite books from the same IP, and the API allows 10 bookings per IP per
 * 10 minutes. Phase 12 specs book often, so they hand that budget back when they finish and the
 * specs after them keep theirs. (Only this stack's own Redis index is touched.)
 */
export async function resetBookingLimits(): Promise<void> {
  const redis = new Redis(E2E.redisUrl);
  try {
    const keys: string[] = [];
    for await (const batch of redis.scanStream({ match: 'rl:public-booking-create-ip:*' })) {
      keys.push(...(batch as string[]));
    }
    if (keys.length > 0) await redis.del(...keys);
  } finally {
    await redis.quit();
  }
}
