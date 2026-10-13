import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { sendLockKey } from '@scheduler/email-engine';

import { createSendLock, LOCK_TTL_MS } from '../../outbound/send-lock';
import { createDomainThrottle } from '../domain-throttle';
import { DEFAULT_RATES } from '../groups';
import { createWarmupCounter } from '../warmup-counter';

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

describe('domain throttle (token bucket)', () => {
  it('lets 20 google messages through per minute, then asks the 21st to wait', async () => {
    const now = 1_000_000;
    const throttle = createDomainThrottle({ redis, rates: DEFAULT_RATES, now: () => now });

    const waits = [];
    for (let i = 0; i < 21; i += 1) waits.push(await throttle.take('google'));

    expect(waits.slice(0, 20).every((wait) => wait === 0)).toBe(true);
    expect(waits[20]).toBeGreaterThan(0);
    expect(waits[20]).toBeLessThanOrEqual(3_000);
  });

  it('refills over time and keeps groups apart', async () => {
    let now = 0;
    const throttle = createDomainThrottle({
      redis,
      rates: { ...DEFAULT_RATES, microsoft: 1 },
      now: () => now,
    });

    expect(await throttle.take('microsoft')).toBe(0);
    expect(await throttle.take('microsoft')).toBeGreaterThan(0);
    expect(await throttle.take('domain:example.org')).toBe(0);
    now += 60_000;
    expect(await throttle.take('microsoft')).toBe(0);
  });
});

describe('send lock', () => {
  it('is held by one worker at a time and released by its owner only', async () => {
    const a = createSendLock(redis, 'worker-a');
    const b = createSendLock(redis, 'worker-b');

    const held = await a.acquire('m1');
    expect(held).not.toBeNull();
    expect(await b.acquire('m1')).toBeNull();
    expect(await redis.pttl(sendLockKey('m1'))).toBeGreaterThan(LOCK_TTL_MS - 5_000);

    await redis.set(sendLockKey('m1'), 'someone-else');
    await held?.release();
    expect(await redis.get(sendLockKey('m1'))).toBe('someone-else');

    await redis.del(sendLockKey('m1'));
    expect(await b.acquire('m1')).not.toBeNull();
  });
});

describe('warm-up counter', () => {
  it('counts per domain, provider group and UTC day, kept for 48 h (Phase 10 M10)', async () => {
    const counter = createWarmupCounter(redis);
    const day1 = Date.UTC(2026, 9, 4, 12);

    expect(await counter.take('example.com', 'gmail', day1)).toBe(0);
    expect(await counter.take('example.com', 'gmail', day1)).toBe(1);
    expect(await counter.take('example.com', 'outlook', day1)).toBe(0);
    expect(await counter.take('example.com', 'gmail', day1 + 86_400_000)).toBe(0);
    await counter.giveBack('example.com', 'gmail', day1);
    expect(await redis.get('warmup:example.com:gmail:2026-10-04')).toBe('1');
    expect(await redis.pttl('warmup:example.com:gmail:2026-10-04')).toBeGreaterThan(86_400_000);
  });
});
