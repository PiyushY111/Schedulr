import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { getAvailabilityVersion, invalidateAvailability } from '../availability';
import { availabilityVersionKey, slotsCacheKey } from '../keys';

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

describe('availability version', () => {
  it('starts at 0 and goes up by one per invalidation', async () => {
    expect(await getAvailabilityVersion(redis, 'owner-a')).toBe(0);

    await invalidateAvailability(redis, 'owner-a');
    const second = await invalidateAvailability(redis, 'owner-a');

    expect(second).toBe(2);
    expect(await getAvailabilityVersion(redis, 'owner-a')).toBe(2);
  });

  it('is independent per owner', async () => {
    await invalidateAvailability(redis, 'owner-a');

    expect(await getAvailabilityVersion(redis, 'owner-b')).toBe(0);
    expect(await redis.get(availabilityVersionKey('owner-a'))).toBe('1');
  });
});

describe('slotsCacheKey', () => {
  it('embeds the version and every request parameter', () => {
    expect(
      slotsCacheKey({
        ownerId: 'o1',
        version: 3,
        eventTypeId: 'e1',
        duration: 30,
        timeZone: 'Asia/Kolkata',
        from: '2026-10-05',
        to: '2026-10-11',
      }),
    ).toBe('slots:o1:v3:e1:30:Asia/Kolkata:2026-10-05:2026-10-11');
  });
});
