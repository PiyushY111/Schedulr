import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { flushTestRedis } from '@scheduler/testing';

import { CHALLENGE_TTL_SEC, createTwoFactorStore, SETUP_TTL_SEC } from '../challenge.store';

let redis: Redis;
let store: ReturnType<typeof createTwoFactorStore>;

beforeAll(() => {
  redis = new Redis(inject('redisUrl'));
  store = createTwoFactorStore(redis);
});

afterAll(async () => {
  await redis.quit();
});

beforeEach(async () => {
  await flushTestRedis(redis);
});

describe('sign-in challenges', () => {
  it('stores only a hash of the token, for five minutes', async () => {
    const token = await store.createChallenge('user-1');

    const keys = await redis.keys('*');
    expect(keys.join()).not.toContain(token);
    expect(await redis.ttl(keys[0] ?? '')).toBeGreaterThan(CHALLENGE_TTL_SEC - 5);
    expect(await store.getChallenge(token)).toEqual({ userId: 'user-1', failures: 0 });
  });

  it('counts failures and can be finished exactly once', async () => {
    const token = await store.createChallenge('user-1');

    expect(await store.recordChallengeFailure(token)).toBe(1);
    expect(await store.recordChallengeFailure(token)).toBe(2);
    expect(await store.getChallenge(token)).toEqual({ userId: 'user-1', failures: 2 });
    const finishes = await Promise.all([
      store.finishChallenge(token),
      store.finishChallenge(token),
    ]);
    expect(finishes.sort()).toEqual([false, true]);
    expect(await store.getChallenge(token)).toBeNull();
  });

  it('knows nothing of unknown or malformed tokens', async () => {
    expect(await store.getChallenge('nope')).toBeNull();
    expect(await store.recordChallengeFailure('nope')).toBe(0);
    expect(await redis.keys('*')).toEqual([]);
  });
});

describe('pending setup', () => {
  it('keeps one pending secret per user for ten minutes, until cleared', async () => {
    await store.saveSetup('user-1', 'v1.encrypted');

    expect(await store.getSetup('user-1')).toBe('v1.encrypted');
    expect(await redis.ttl((await redis.keys('*'))[0] ?? '')).toBeGreaterThan(SETUP_TTL_SEC - 5);
    await store.clearSetup('user-1');
    expect(await store.getSetup('user-1')).toBeNull();
  });
});
