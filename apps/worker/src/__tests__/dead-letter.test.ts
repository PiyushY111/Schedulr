import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import { flushTestRedis, truncateAll } from '@scheduler/testing';

import { recordDeadLetter } from '../dead-letter';

import { getTestPrisma, getTestRedis, silentLogger } from './helpers';

describe('recordDeadLetter', () => {
  let prisma: PrismaClient;
  let redis: Redis;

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
  });

  it('upserts a failed job idempotently on (queue, jobId)', async () => {
    const jobInput = {
      queueName: 'email',
      id: 'job-123',
      name: 'send-confirmation',
      data: { to: 'user@example.com' },
      attemptsMade: 1,
      stacktrace: ['Error: connection timeout\n    at sendEmail'],
    };

    await recordDeadLetter(prisma, jobInput, new Error('connection timeout'), silentLogger);

    let rows = await prisma.deadLetterJob.findMany({ where: { jobId: 'job-123' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      queue: 'email',
      jobId: 'job-123',
      name: 'send-confirmation',
      failedReason: 'connection timeout',
      attemptsMade: 1,
    });

    // Record the same job again on attempt 2
    const updatedInput = {
      ...jobInput,
      attemptsMade: 2,
    };
    await recordDeadLetter(prisma, updatedInput, new Error('still down'), silentLogger);

    rows = await prisma.deadLetterJob.findMany({ where: { jobId: 'job-123' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      queue: 'email',
      jobId: 'job-123',
      failedReason: 'still down',
      attemptsMade: 2,
    });
  });

  it('handles missing jobId, missing stacktrace, non-Error error, and missing data', async () => {
    const jobInput = {
      queueName: 'reminders',
      name: 'notify',
      data: undefined,
      attemptsMade: 1,
    };

    await recordDeadLetter(prisma, jobInput, 'string error occurred', silentLogger);

    const rows = await prisma.deadLetterJob.findMany({ where: { jobId: 'unknown' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      queue: 'reminders',
      jobId: 'unknown',
      failedReason: 'string error occurred',
      stacktrace: [],
    });
  });

  it('extracts stacktrace from Error object if job.stacktrace is empty', async () => {
    const err = new Error('error with stack');
    const jobInput = {
      queueName: 'email',
      id: 'job-stack-test',
      name: 'send',
      data: {},
      stacktrace: [],
      attemptsMade: 1,
    };

    await recordDeadLetter(prisma, jobInput, err, silentLogger);

    const rows = await prisma.deadLetterJob.findMany({ where: { jobId: 'job-stack-test' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.stacktrace.length).toBeGreaterThan(0);
  });

  it('logs errors and does not crash when Prisma throws', async () => {
    const brokenPrisma = {
      deadLetterJob: {
        upsert: vi.fn().mockRejectedValue(new Error('PostgreSQL connection terminated')),
      },
    } as unknown as PrismaClient;

    const errorLogger = {
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
    };

    await expect(
      recordDeadLetter(
        brokenPrisma,
        {
          queueName: 'maintenance',
          id: 'job-999',
          name: 'test',
          data: {},
          attemptsMade: 3,
        },
        new Error('original error'),
        errorLogger as never,
      ),
    ).resolves.not.toThrow();

    expect(errorLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        queue: 'maintenance',
        jobId: 'job-999',
      }),
      'Failed to record dead-letter job in PostgreSQL',
    );
  });
});
