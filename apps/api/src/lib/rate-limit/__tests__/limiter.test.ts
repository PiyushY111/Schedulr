import { createHash } from 'node:crypto';

import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { flushTestRedis } from '@scheduler/testing';

import { createLimiter, RedisUnavailableError } from '../limiter';
import type { RateLimitPolicy } from '../limiter';

/** Real Redis (Testcontainers): the Lua script is the thing under test. */
const THREE_PER_MINUTE: RateLimitPolicy = {
  name: 'test-three',
  limit: 3,
  windowMs: 60_000,
  onRedisError: 'closed',
};

let redis: Redis;
let now: number;
const clock = () => now;

beforeAll(() => {
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await redis.quit();
});

beforeEach(async () => {
  await flushTestRedis(redis);
  now = 1_700_000_000_000;
});

const consumeTimes = async (count: number, id = 'client') => {
  const limiter = createLimiter(redis, clock);
  const results = [];
  for (let i = 0; i < count; i += 1) results.push(await limiter.consume(THREE_PER_MINUTE, id));
  return results;
};

describe('sliding window limiter (real Redis)', () => {
  it('allows exactly N requests in the window and refuses N+1', async () => {
    const results = await consumeTimes(4);

    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results.map((r) => r.remaining)).toEqual([2, 1, 0, 0]);
  });

  it('reports when the oldest request leaves the window', async () => {
    const limiter = createLimiter(redis, clock);
    await limiter.consume(THREE_PER_MINUTE, 'c');
    now += 10_000;
    await limiter.consume(THREE_PER_MINUTE, 'c');
    await limiter.consume(THREE_PER_MINUTE, 'c');

    const refused = await limiter.consume(THREE_PER_MINUTE, 'c');

    expect(refused).toMatchObject({ allowed: false, limit: 3, remaining: 0, resetMs: 50_000 });
  });

  it('slides: a request becomes possible again once the oldest one expires', async () => {
    const limiter = createLimiter(redis, clock);
    await limiter.consume(THREE_PER_MINUTE, 'c');
    now += 30_000;
    await limiter.consume(THREE_PER_MINUTE, 'c');
    await limiter.consume(THREE_PER_MINUTE, 'c');
    expect((await limiter.consume(THREE_PER_MINUTE, 'c')).allowed).toBe(false);

    now += 30_001;

    const after = await limiter.consume(THREE_PER_MINUTE, 'c');
    expect(after).toMatchObject({ allowed: true, remaining: 0 });
  });

  it('does not count refused requests (a flood cannot extend its own lockout)', async () => {
    const limiter = createLimiter(redis, clock);
    await consumeTimes(3, 'c');
    for (let i = 0; i < 10; i += 1) await limiter.consume(THREE_PER_MINUTE, 'c');

    now += 60_001;

    expect((await limiter.consume(THREE_PER_MINUTE, 'c')).allowed).toBe(true);
  });

  it('counts identifiers independently', async () => {
    await consumeTimes(3, 'a');

    const [other] = await consumeTimes(1, 'b');

    expect(other?.allowed).toBe(true);
  });

  it('stores only hashed identifiers, under rl:<policy>:, with an expiry', async () => {
    await consumeTimes(1, 'jane@example.com');

    const hash = createHash('sha256').update('jane@example.com').digest('hex');
    expect(await redis.keys('rl:*')).toEqual([`rl:test-three:${hash}`]);
    expect(await redis.pttl(`rl:test-three:${hash}`)).toBeGreaterThan(0);
  });

  it('shares counters between limiter instances (two API processes)', async () => {
    const second = new Redis(inject('redisUrl'));
    // The limiter fails fast while a client is still connecting, so wait like a started process.
    await new Promise((resolve) => second.once('ready', resolve));
    const a = createLimiter(redis, clock);
    const b = createLimiter(second, clock);
    await a.consume(THREE_PER_MINUTE, 'c');
    await b.consume(THREE_PER_MINUTE, 'c');
    await a.consume(THREE_PER_MINUTE, 'c');

    expect((await b.consume(THREE_PER_MINUTE, 'c')).allowed).toBe(false);
    await second.quit();
  });

  it('throws RedisUnavailableError without waiting when Redis is not connected', async () => {
    const offline = new Redis('redis://127.0.0.1:1', { lazyConnect: true });
    const limiter = createLimiter(offline, clock);

    await expect(limiter.consume(THREE_PER_MINUTE, 'c')).rejects.toBeInstanceOf(
      RedisUnavailableError,
    );
    offline.disconnect();
  });
});
