// waitForRedis lives in @scheduler/jobs; it is tested here because this package has a real Redis.
import { Redis } from 'ioredis';
import { afterEach, describe, expect, inject, it } from 'vitest';

import { createRedisConnection, waitForRedis } from '@scheduler/jobs';

const opened: Redis[] = [];
const track = (redis: Redis) => {
  redis.on('error', () => undefined);
  opened.push(redis);
  return redis;
};

afterEach(() => {
  for (const redis of opened.splice(0)) redis.disconnect();
});

describe('waitForRedis', () => {
  it('connects a lazy connection that has not started', async () => {
    const redis = track(createRedisConnection(inject('redisUrl'), 'producer'));

    await waitForRedis(redis, 2000);

    expect(redis.status).toBe('ready');
  });

  it('waits for a connection that is already connecting (e.g. started by a BullMQ Queue)', async () => {
    const redis = track(createRedisConnection(inject('redisUrl'), 'producer'));
    void redis.connect();

    await waitForRedis(redis, 2000);

    expect(redis.status).toBe('ready');
  });

  it('returns immediately when already ready', async () => {
    const redis = track(new Redis(inject('redisUrl')));
    await waitForRedis(redis, 2000);

    await expect(waitForRedis(redis, 1)).resolves.toBeUndefined();
  });

  it('rejects when Redis stays unreachable past the timeout', async () => {
    const redis = track(
      new Redis('redis://127.0.0.1:1', { lazyConnect: false, maxRetriesPerRequest: 1 }),
    );

    await expect(waitForRedis(redis, 300)).rejects.toThrow(/not ready after 300 ms/);
  });
});
