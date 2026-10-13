import { describe, expect, it } from 'vitest';

import { warmupCapFor } from '../warmup';
import { createWarmupCounter } from '../warmup-counter';

const DAY = 86_400_000;
const START = Date.UTC(2026, 9, 1, 9);

/** incr/decr/pexpire over a Map, like Redis. */
function fakeRedis() {
  const values = new Map<string, number>();
  const ttls = new Map<string, number>();
  return {
    values,
    ttls,
    incr: (key: string) => {
      values.set(key, (values.get(key) ?? 0) + 1);
      return Promise.resolve(values.get(key) ?? 0);
    },
    decr: (key: string) => {
      values.set(key, (values.get(key) ?? 0) - 1);
      return Promise.resolve(values.get(key) ?? 0);
    },
    pexpire: (key: string, ms: number) => {
      ttls.set(key, ms);
      return Promise.resolve(1);
    },
  };
}

describe('warmupCapFor (Phase 10 M10)', () => {
  it('uses the default ramp from the start day, then no cap', () => {
    const domain = { warmupStartedAt: START, warmupSchedule: null };

    expect(warmupCapFor(domain, START)).toBe(50);
    expect(warmupCapFor(domain, START + 4 * DAY)).toBe(400);
    expect(warmupCapFor(domain, START + 27 * DAY)).toBe(null);
  });

  it('uses an edited schedule, and no cap without a start', () => {
    const schedule = { steps: [{ day: 1, cap: 10 }], unlimitedFromDay: 3 };

    expect(warmupCapFor({ warmupStartedAt: START, warmupSchedule: schedule }, START)).toBe(10);
    expect(warmupCapFor({ warmupStartedAt: null, warmupSchedule: schedule }, START)).toBe(null);
  });
});

describe('warm-up counter', () => {
  it('counts per domain, provider group and UTC day, and gives a slot back', async () => {
    const redis = fakeRedis();
    const counter = createWarmupCounter(redis);
    const now = Date.UTC(2026, 9, 13, 10);

    expect(await counter.take('Example.com', 'gmail', now)).toBe(0);
    expect(await counter.take('example.com', 'gmail', now)).toBe(1);
    expect(await counter.take('example.com', 'outlook', now)).toBe(0);
    await counter.giveBack('example.com', 'gmail', now);

    expect(redis.values.get('warmup:example.com:gmail:2026-10-13')).toBe(1);
    expect(redis.ttls.get('warmup:example.com:gmail:2026-10-13')).toBe(2 * DAY);
  });
});
