import { describe, expect, it } from 'vitest';

import { createSyncLock, syncLockKey } from '../sync-lock';
import type { LockRedis } from '../sync-lock';

/**
 * Phase 9 M2: two workers never sync the same calendar at once. An in-memory stand-in for the
 * three Redis operations the lock uses (SET NX PX, and the compare-and-delete / compare-and-
 * extend scripts), with a manual clock for expiry.
 */
function fakeRedis() {
  let now = 0;
  const store = new Map<string, { value: string; expiresAt: number }>();
  const live = (key: string) => {
    const entry = store.get(key);
    if (entry !== undefined && entry.expiresAt <= now) store.delete(key);
    return store.get(key);
  };
  const redis: LockRedis = {
    set(key, value, _px, ttl, _nx) {
      if (live(key) !== undefined) return Promise.resolve(null);
      store.set(key, { value, expiresAt: now + ttl });
      return Promise.resolve('OK');
    },
    eval(script, _keys, key, token, ttl) {
      const entry = live(String(key));
      if (entry?.value !== token) return Promise.resolve(0);
      if (script.includes('pexpire')) entry.expiresAt = now + Number(ttl);
      else store.delete(String(key));
      return Promise.resolve(1);
    },
  };
  return {
    redis,
    advance: (ms: number) => {
      now += ms;
    },
    has: (key: string) => live(key) !== undefined,
  };
}

const CAL = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';

describe('sync lock', () => {
  it('lets one holder in per calendar until it releases', async () => {
    const { redis, has } = fakeRedis();
    let n = 0;
    const lock = createSyncLock(redis, { ttlMs: 1000, token: () => `t${String((n += 1))}` });

    const first = await lock.acquire(CAL);
    const second = await lock.acquire(CAL);
    const other = await lock.acquire('another-calendar');
    await first?.release();
    const third = await lock.acquire(CAL);

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(other).not.toBeNull();
    expect(third).not.toBeNull();
    expect(has(syncLockKey(CAL))).toBe(true);
  });

  it('expires on its own, so a crashed worker cannot block a calendar forever', async () => {
    const { redis, advance } = fakeRedis();
    const lock = createSyncLock(redis, { ttlMs: 1000 });

    await lock.acquire(CAL);
    advance(1001);

    expect(await lock.acquire(CAL)).not.toBeNull();
  });

  it('extends while held, and reports a lease lost to expiry', async () => {
    const { redis, advance } = fakeRedis();
    const lock = createSyncLock(redis, { ttlMs: 1000 });

    const lease = await lock.acquire(CAL);
    advance(900);
    expect(await lease?.extend()).toBe(true);
    advance(900);
    expect(await lock.acquire(CAL)).toBeNull();
    advance(200);
    expect(await lease?.extend()).toBe(false);
  });

  it('never releases a lock someone else took after ours expired', async () => {
    const { redis, advance, has } = fakeRedis();
    let n = 0;
    const lock = createSyncLock(redis, { ttlMs: 1000, token: () => `t${String((n += 1))}` });

    const stale = await lock.acquire(CAL);
    advance(1001);
    await lock.acquire(CAL);
    await stale?.release();

    expect(has(syncLockKey(CAL))).toBe(true);
  });
});
