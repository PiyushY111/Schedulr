import type { Redis } from 'ioredis';

/** Clears the test Redis database. Call in `beforeEach` for isolation. */
export async function flushTestRedis(redis: Redis): Promise<void> {
  await redis.flushdb();
}
