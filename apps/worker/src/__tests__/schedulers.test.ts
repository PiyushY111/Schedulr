import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { flushTestRedis } from '@scheduler/testing';

import {
  CALENDAR_REFRESH_SCHEDULER_ID,
  EMAIL_SWEEP_EVERY_MS,
  EMAIL_SWEEP_SCHEDULER_ID,
  OUTBOX_RELAY_EVERY_MS,
  OUTBOX_RELAY_SCHEDULER_ID,
  registerCalendarSchedulers,
  registerEmailSweeper,
  registerOutboxRelay,
  registerReminderRecovery,
  REMINDER_RECOVERY_BOOT_JOB_ID,
  REMINDER_RECOVERY_EVERY_MS,
  REMINDER_RECOVERY_SCHEDULER_ID,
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

    expect(schedulers).toHaveLength(10);
    const keys = schedulers.map((s) => s.key).sort();
    expect(keys).toEqual(
      [
        SCHEDULER_IDS.HEARTBEAT,
        SCHEDULER_IDS.PURGE_DEAD_LETTERS,
        SCHEDULER_IDS.PURGE_EXPIRED_SESSIONS,
        SCHEDULER_IDS.PURGE_VERIFICATION_TOKENS,
        SCHEDULER_IDS.PURGE_DOMAIN_EVENTS,
        SCHEDULER_IDS.HOLIDAYS_YEARLY,
        SCHEDULER_IDS.PURGE_SLOT_HOLDS,
        SCHEDULER_IDS.RETIRE_ONE_OFFS,
        SCHEDULER_IDS.APPROVAL_SWEEP,
        SCHEDULER_IDS.WAITLIST_SWEEP,
      ].sort(),
    );
    const sweep = schedulers.find((s) => s.key === SCHEDULER_IDS.APPROVAL_SWEEP);
    expect([sweep?.every, sweep?.name]).toEqual([600_000, 'approval-sweep']);
    // Phase 13 M6: overdue waitlist offers, every 5 minutes.
    const waitlist = schedulers.find((s) => s.key === SCHEDULER_IDS.WAITLIST_SWEEP);
    expect([waitlist?.every, waitlist?.name]).toEqual([300_000, 'waitlist-sweep']);
    const holds = schedulers.find((s) => s.key === SCHEDULER_IDS.PURGE_SLOT_HOLDS);
    expect([holds?.pattern, holds?.tz, holds?.name]).toEqual([
      '30 4 * * *',
      'UTC',
      'purge-slot-holds',
    ]);
    const holidays = schedulers.find((s) => s.key === SCHEDULER_IDS.HOLIDAYS_YEARLY);
    expect([holidays?.pattern, holidays?.tz, holidays?.name]).toEqual([
      '0 4 1 12 *',
      'UTC',
      'holidays-yearly',
    ]);
    const outbox = schedulers.find((s) => s.key === SCHEDULER_IDS.PURGE_DOMAIN_EVENTS);
    expect([outbox?.pattern, outbox?.name]).toEqual(['0 4 * * *', 'purge-domain-events']);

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

  it('registers the calendar schedulers once each (refresh-all every BUSY_REFRESH_INTERVAL_MIN)', async () => {
    await registerCalendarSchedulers(queue, 10, silentLogger);
    await registerCalendarSchedulers(queue, 10, silentLogger);

    const schedulers = await queue.getJobSchedulers();

    expect(schedulers).toHaveLength(4);
    expect(schedulers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: CALENDAR_REFRESH_SCHEDULER_ID,
          name: 'refresh-all',
          every: 600_000,
        }),
        expect.objectContaining({ name: 'renew-channels', every: 3_600_000 }),
        expect.objectContaining({ name: 'safety-poll', every: 3_600_000 }),
        expect.objectContaining({ name: 'reconcile', pattern: '30 3 * * *' }),
      ]),
    );
  });
});

describe('registerOutboxRelay', () => {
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
    queue = createTestQueue('domain-events', redis);
  });

  afterEach(async () => {
    await queue.close();
  });

  it('runs the relay every 2 s, once however often the worker restarts', async () => {
    await registerOutboxRelay(queue, silentLogger);
    await registerOutboxRelay(queue, silentLogger);

    const schedulers = await queue.getJobSchedulers();

    expect(schedulers.map((s) => [s.key, s.name, Number(s.every)])).toEqual([
      [OUTBOX_RELAY_SCHEDULER_ID, 'relay', OUTBOX_RELAY_EVERY_MS],
    ]);
  });
});

describe('registerEmailSweeper', () => {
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
    queue = createTestQueue('email', redis);
  });

  afterEach(async () => {
    await queue.close();
  });

  it('sweeps the email outbox every minute, once however often the worker restarts', async () => {
    await registerEmailSweeper(queue, silentLogger);
    await registerEmailSweeper(queue, silentLogger);

    const schedulers = await queue.getJobSchedulers();

    expect(schedulers.map((s) => [s.key, s.name, Number(s.every)])).toEqual([
      [EMAIL_SWEEP_SCHEDULER_ID, 'sweep-outbox', EMAIL_SWEEP_EVERY_MS],
    ]);
  });
});

describe('registerReminderRecovery', () => {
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
    queue = createTestQueue('reminders', redis);
  });

  afterEach(async () => {
    await queue.close();
  });

  it('recovers every 15 minutes and once at boot, however often the worker restarts', async () => {
    await registerReminderRecovery(queue, silentLogger);
    await registerReminderRecovery(queue, silentLogger);

    const schedulers = await queue.getJobSchedulers();
    expect(schedulers.map((s) => [s.key, s.name, Number(s.every)])).toEqual([
      [REMINDER_RECOVERY_SCHEDULER_ID, 'recover', REMINDER_RECOVERY_EVERY_MS],
    ]);
    expect((await queue.getJob(REMINDER_RECOVERY_BOOT_JOB_ID))?.name).toBe('recover');
  });
});
