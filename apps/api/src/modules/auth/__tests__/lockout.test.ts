import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { flushTestRedis } from '@scheduler/testing';

import { createLockout } from '../lockout';

let redis: Redis;

beforeAll(() => {
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await redis.quit();
});

beforeEach(async () => {
  await flushTestRedis(redis);
});

async function fail(lockout: ReturnType<typeof createLockout>, key: string, times: number) {
  for (let i = 0; i < times; i += 1) {
    expect(await lockout.reserve(key)).toBe(0);
    await lockout.recordFailure(key);
  }
}

describe('lockout', () => {
  it('allows an attempt before any failure', async () => {
    expect(await createLockout(redis).reserve('k')).toBe(0);
  });

  it('locks on the 5th failure for ~15 minutes', async () => {
    const lockout = createLockout(redis);
    await fail(lockout, 'k', 5);

    const seconds = await lockout.reserve('k');

    expect(seconds).toBeGreaterThan(14 * 60);
    expect(seconds).toBeLessThanOrEqual(15 * 60);
  });

  it('allows at most 5 concurrent attempts per key, however many arrive at once', async () => {
    const lockout = createLockout(redis);

    const results = await Promise.all(Array.from({ length: 12 }, () => lockout.reserve('k')));

    expect(results.filter((seconds) => seconds === 0)).toHaveLength(5);
  });

  it('keeps keys independent, and reset clears a lock', async () => {
    const lockout = createLockout(redis);
    await fail(lockout, 'a', 5);

    expect(await lockout.reserve('b')).toBe(0);
    await lockout.reset('a');
    expect(await lockout.reserve('a')).toBe(0);
  });
});
