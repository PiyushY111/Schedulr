import type { Queue, QueueEvents, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import { QueueName } from '@scheduler/jobs';
import { flushTestRedis, truncateAll } from '@scheduler/testing';

import { createWorker } from '../worker-factory';

import {
  createTestQueue,
  createTestQueueEvents,
  createTestRedis,
  getTestPrisma,
  getTestRedis,
  silentLogger,
  waitForJobEvent,
} from './helpers';

describe('worker retry & dead-letter behavior', () => {
  let prisma: PrismaClient;
  let redis: Redis;

  let queueRedis: Redis;
  let eventsRedis: Redis;
  let workerRedis: Redis;

  let queue: Queue | undefined;
  let events: QueueEvents | undefined;
  let worker: Worker | undefined;

  beforeAll(() => {
    prisma = getTestPrisma();
    redis = getTestRedis();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await redis.quit();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    await flushTestRedis(redis);

    queueRedis = createTestRedis();
    eventsRedis = createTestRedis();
    workerRedis = createTestRedis();
  });

  afterEach(async () => {
    if (worker) {
      await worker.close();
      worker = undefined;
    }
    if (events) {
      await events.close();
      events = undefined;
    }
    if (queue) {
      await queue.close();
      queue = undefined;
    }

    workerRedis.disconnect();
    eventsRedis.disconnect();
    queueRedis.disconnect();
  });

  it('retries with backoff and succeeds on attempt 3 without creating a dead-letter row', async () => {
    const queueName = 'maintenance';
    queue = createTestQueue(queueName, queueRedis);
    events = createTestQueueEvents(queueName, eventsRedis);
    await events.waitUntilReady();

    let attemptsCount = 0;
    const processor = async () => {
      await Promise.resolve();
      attemptsCount++;
      if (attemptsCount < 3) {
        throw new Error(`Transient failure on attempt ${String(attemptsCount)}`);
      }
      return { success: true };
    };

    worker = createWorker(queueName, processor, {
      connection: workerRedis,
      logger: silentLogger,
      prisma,
      concurrency: 1,
    });
    await worker.waitUntilReady();

    const job = await queue.add(
      'heartbeat',
      {},
      {
        attempts: 3,
        backoff: { type: 'fixed', delay: 20 },
      },
    );

    await waitForJobEvent(events, String(job.id), 'completed');

    expect(attemptsCount).toBe(3);

    const deadLetters = await prisma.deadLetterJob.findMany({
      where: { jobId: String(job.id) },
    });
    expect(deadLetters).toHaveLength(0);
  });

  it('records exactly one dead-letter row when all retries are exhausted', async () => {
    const queueName = 'maintenance';
    queue = createTestQueue(queueName, queueRedis);
    events = createTestQueueEvents(queueName, eventsRedis);
    await events.waitUntilReady();

    let attemptsCount = 0;
    const processor = async () => {
      await Promise.resolve();
      attemptsCount++;
      throw new Error(`Permanent error attempt ${String(attemptsCount)}`);
    };

    worker = createWorker(queueName, processor, {
      connection: workerRedis,
      logger: silentLogger,
      prisma,
      concurrency: 1,
    });
    await worker.waitUntilReady();

    const job = await queue.add(
      'heartbeat',
      {},
      {
        attempts: 3,
        backoff: { type: 'fixed', delay: 20 },
      },
    );

    await waitForJobEvent(events, String(job.id), 'failed');

    expect(attemptsCount).toBe(3);

    await vi.waitFor(
      async () => {
        const deadLetters = await prisma.deadLetterJob.findMany({
          where: { jobId: String(job.id) },
        });
        expect(deadLetters).toHaveLength(1);
        expect(deadLetters[0]).toMatchObject({
          queue: queueName,
          jobId: String(job.id),
          name: 'heartbeat',
          attemptsMade: 3,
          failedReason: 'Permanent error attempt 3',
        });
      },
      { timeout: 3000, interval: 50 },
    );
  });

  it('halts retries immediately on invalid payload and creates a dead-letter row after 1 attempt', async () => {
    const queueName = QueueName.MAINTENANCE;
    queue = createTestQueue(queueName, queueRedis);
    events = createTestQueueEvents(queueName, eventsRedis);
    await events.waitUntilReady();

    let processorExecuted = false;
    const processor = async () => {
      await Promise.resolve();
      processorExecuted = true;
      return { success: true };
    };

    worker = createWorker(queueName, processor, {
      connection: workerRedis,
      logger: silentLogger,
      prisma,
      concurrency: 1,
    });
    await worker.waitUntilReady();

    // olderThanDays: -99 violates min(1) zod validation
    const job = await queue.add(
      'purge-dead-letters',
      { olderThanDays: -99 },
      {
        attempts: 5,
        backoff: { type: 'fixed', delay: 20 },
      },
    );

    await waitForJobEvent(events, String(job.id), 'failed');

    expect(processorExecuted).toBe(false);

    await vi.waitFor(
      async () => {
        const deadLetters = await prisma.deadLetterJob.findMany({
          where: { jobId: String(job.id) },
        });
        expect(deadLetters).toHaveLength(1);
        expect(deadLetters[0]?.attemptsMade).toBe(1);
        expect(deadLetters[0]?.failedReason).toContain('olderThanDays');
      },
      { timeout: 3000, interval: 50 },
    );
  });

  it('skips payload validation when skipPayloadValidation is true', async () => {
    const queueName = QueueName.MAINTENANCE;
    queue = createTestQueue(queueName, queueRedis);
    events = createTestQueueEvents(queueName, eventsRedis);
    await events.waitUntilReady();

    let processedData: unknown = null;
    const processor = async (j: { data: unknown }) => {
      await Promise.resolve();
      processedData = j.data;
      return { success: true };
    };

    worker = createWorker(queueName, processor, {
      connection: workerRedis,
      logger: silentLogger,
      prisma,
      concurrency: 1,
      skipPayloadValidation: true,
    });
    await worker.waitUntilReady();

    const job = await queue.add('custom-unvalidated-job', { arbitrary: 123 });
    await waitForJobEvent(events, String(job.id), 'completed');

    expect(processedData).toEqual({ arbitrary: 123 });
  });

  it('handles worker error events and undefined job in failed listener', async () => {
    await Promise.resolve();
    const errorLogger = {
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
      child: () => errorLogger,
    };

    worker = createWorker('maintenance', async () => Promise.resolve(undefined), {
      connection: workerRedis,
      logger: errorLogger as never,
      prisma,
    });

    // Trigger error event
    worker.emit('error', new Error('redis failure'));
    expect(errorLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ queue: 'maintenance' }),
      'Worker connection error',
    );

    // Trigger failed event with undefined job
    worker.emit('failed', undefined, new Error('orphan fail'), 'active');
  });
});
