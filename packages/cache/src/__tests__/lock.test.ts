import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createRedisLock, LockTimeoutError } from '../lock';

let redis: Redis;

beforeAll(() => {
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await redis.quit();
});

beforeEach(async () => {
  await redis.flushdb();
});

describe('redis lock', () => {
  it('runs one holder at a time and releases after each', async () => {
    const lock = createRedisLock(redis);
    let inside = 0;
    let maxInside = 0;

    await Promise.all(
      Array.from({ length: 5 }, () =>
        lock.withLock('lock:test', 5_000, async () => {
          inside += 1;
          maxInside = Math.max(maxInside, inside);
          await new Promise((resolve) => setTimeout(resolve, 20));
          inside -= 1;
        }),
      ),
    );

    expect(maxInside).toBe(1);
    expect(await redis.exists('lock:test')).toBe(0);
  });

  it('releases on failure and never deletes a lock someone else now holds', async () => {
    const lock = createRedisLock(redis);

    await expect(
      lock.withLock('lock:fail', 5_000, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect(await redis.exists('lock:fail')).toBe(0);

    await lock.withLock('lock:stolen', 5_000, async () => {
      await redis.set('lock:stolen', 'someone-else');
    });
    expect(await redis.get('lock:stolen')).toBe('someone-else');
  });

  it('gives up after the ttl when the holder never lets go', async () => {
    await redis.set('lock:stuck', 'holder', 'PX', 60_000);
    let clock = 0;
    const lock = createRedisLock(redis, {
      now: () => clock,
      sleep: () => Promise.resolve(void (clock += 30)),
    });

    await expect(lock.withLock('lock:stuck', 100, () => Promise.resolve())).rejects.toBeInstanceOf(
      LockTimeoutError,
    );
  });
});
