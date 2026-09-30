import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { flushTestRedis } from '@scheduler/testing';

import {
  CALENDAR_REFRESH_SCHEDULER_ID,
  registerCalendarSchedulers,
  registerSchedulers,
  SCHEDULER_IDS,
} from '../schedulers/register';

import { createTestQueue, getTestRedis, silentLogger } from './helpers';

describe('registerSchedulers', () => {
  let redis: Redis;
  let queue: Queue;

  beforeAll(() => {
    redis = getTestRedis();
  });

  afterAll(async () => {
    await redis.quit();
  });

  beforeEach(async () => {
    await flushTestRedis(redis);
    queue = createTestQueue('maintenance', redis);
  });

  afterEach(async () => {
    await queue.close();
  });

  it('registers the expected repeatable schedulers idempotently', async () => {
    // Calling register twice simulates worker reboots
    await registerSchedulers(queue, silentLogger);
    await registerSchedulers(queue, silentLogger);

    const schedulers = await queue.getJobSchedulers();

    expect(schedulers).toHaveLength(4);
    const keys = schedulers.map((s) => s.key).sort();
    expect(keys).toEqual(
      [
        SCHEDULER_IDS.HEARTBEAT,
        SCHEDULER_IDS.PURGE_DEAD_LETTERS,
        SCHEDULER_IDS.PURGE_EXPIRED_SESSIONS,
        SCHEDULER_IDS.PURGE_VERIFICATION_TOKENS,
      ].sort(),
    );

    const heartbeatScheduler = schedulers.find((s) => s.key === SCHEDULER_IDS.HEARTBEAT);
    expect(Number(heartbeatScheduler?.every)).toBe(5 * 60 * 1000);
    expect(heartbeatScheduler?.name).toBe('heartbeat');

    const purgeScheduler = schedulers.find((s) => s.key === SCHEDULER_IDS.PURGE_DEAD_LETTERS);
    expect(purgeScheduler?.pattern).toBe('0 3 * * *');
    expect(purgeScheduler?.tz).toBe('UTC');
    expect(purgeScheduler?.name).toBe('purge-dead-letters');

    const sessions = schedulers.find((s) => s.key === SCHEDULER_IDS.PURGE_EXPIRED_SESSIONS);
    expect(sessions?.pattern).toBe('30 3 * * *');
    expect(sessions?.tz).toBe('UTC');
    expect(sessions?.name).toBe('purge-expired-sessions');

    const tokens = schedulers.find((s) => s.key === SCHEDULER_IDS.PURGE_VERIFICATION_TOKENS);
    expect(tokens?.pattern).toBe('45 3 * * *');
    expect(tokens?.name).toBe('purge-verification-tokens');
  });
});

describe('registerCalendarSchedulers', () => {
  let redis: Redis;
  let queue: Queue;

  beforeAll(() => {
    redis = getTestRedis();
  });

  afterAll(async () => {
    await redis.quit();
  });

  beforeEach(async () => {
    await flushTestRedis(redis);
    queue = createTestQueue('calendar-sync', redis);
  });

  afterEach(async () => {
    await queue.close();
  });

  it('registers the refresh-all scheduler once, every BUSY_REFRESH_INTERVAL_MIN', async () => {
    await registerCalendarSchedulers(queue, 10, silentLogger);
    await registerCalendarSchedulers(queue, 10, silentLogger);

    const schedulers = await queue.getJobSchedulers();

    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({
      key: CALENDAR_REFRESH_SCHEDULER_ID,
      name: 'refresh-all',
      every: 600_000,
    });
  });
});
