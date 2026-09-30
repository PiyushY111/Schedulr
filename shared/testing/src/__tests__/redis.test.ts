import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { startRedis } from '../containers';
import { flushTestRedis } from '../redis';

let redis: Redis;

beforeAll(() => {
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await redis.quit();
});

describe('test redis', () => {
  it('is reachable and flushable', async () => {
    await redis.set('probe', '1');

    await flushTestRedis(redis);

    expect(await redis.get('probe')).toBeNull();
  });

  it('reuses TEST_REDIS_URL without starting a container', async () => {
    const url = inject('redisUrl');

    const service = await startRedis({ TEST_REDIS_URL: url });
    await service.stop();

    expect(service.url).toBe(url);
  });
});
