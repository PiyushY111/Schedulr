import { UnrecoverableError } from 'bullmq';
import type { Job, Queue, QueueEvents, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import { InvalidRecipientError, TemplateDataError } from '@scheduler/email-engine';
import type { SendEmail } from '@scheduler/email-engine';
import { flushTestRedis, truncateAll } from '@scheduler/testing';

import { REDACT_PATHS } from '../logger';
import { createEmailProcessor } from '../processors/email';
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

const LINK = 'http://localhost:5173/auth/verify?token=secret-token-value';
const payload = {
  kind: 'verify-email',
  to: 'jane@example.com',
  data: { name: 'Jane', link: LINK },
};

function fakeSendEmail(failures: Error[] = []) {
  const queue = [...failures];
  return vi.fn<SendEmail>((input) => {
    const failure = queue.shift();
    if (failure !== undefined) return Promise.reject(failure);
    return Promise.resolve({
      messageId: `m-${String(input.dedupeKey)}`,
      status: 'QUEUED' as const,
      deduped: false,
    });
  });
}

describe('email processor (unit)', () => {
  it('runs the outbox sweeper for sweep-outbox jobs', async () => {
    const sweep = vi.fn().mockResolvedValue({ requeued: 1, recovered: 0 });
    const job = { id: 'repeat:email:sweep-outbox:1', name: 'sweep-outbox', data: {} } as Job;

    const result = await createEmailProcessor({ sendEmail: fakeSendEmail(), sweepOutbox: sweep })(
      job,
      {
        logger: silentLogger,
        prisma: {} as PrismaClient,
      },
    );

    expect(result).toEqual({ requeued: 1, recovered: 0 });
    expect(sweep).toHaveBeenCalledOnce();
  });

  it('stores an auth email through the engine: ACCOUNT, registry template, deduped by job id', async () => {
    const sendEmail = fakeSendEmail();
    const job = { id: 'send-auth-verify-email-t1', name: 'send-auth', data: payload } as Job;

    const result = await createEmailProcessor({ sendEmail })(job, {
      prisma: {} as never,
      logger: silentLogger,
    });

    expect(result).toMatchObject({ messageId: 'm-send-auth-verify-email-t1', deduped: false });
    expect(sendEmail).toHaveBeenCalledWith({
      template: 'account.verify-email',
      to: { email: 'jane@example.com', name: 'Jane' },
      category: 'ACCOUNT',
      dedupeKey: 'send-auth-verify-email-t1',
      data: { name: 'Jane', link: LINK, expiresInMinutes: 1440 },
    });
  });

  it('turns invalid template data into an unrecoverable failure', async () => {
    const sendEmail = fakeSendEmail([new TemplateDataError('account.verify-email', 'link')]);
    const job = { id: 'x', name: 'send-auth', data: payload } as Job;

    await expect(
      createEmailProcessor({ sendEmail })(job, { prisma: {} as never, logger: silentLogger }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('ignores unknown job names', async () => {
    const job = { id: '1', name: 'mystery', data: {} } as Job;

    const result = await createEmailProcessor({ sendEmail: fakeSendEmail() })(job, {
      prisma: {} as never,
      logger: silentLogger,
    });

    expect(result).toEqual({ status: 'unknown_job' });
  });
});

describe('email processor (BullMQ)', () => {
  let prisma: PrismaClient;
  let redis: Redis;
  let queueRedis: Redis;
  let eventsRedis: Redis;
  let workerRedis: Redis;
  let queue: Queue;
  let events: QueueEvents;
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
    queue = createTestQueue('email', queueRedis);
    events = createTestQueueEvents('email', eventsRedis);
    await events.waitUntilReady();
  });

  afterEach(async () => {
    await worker?.close();
    worker = undefined;
    await events.close();
    await queue.close();
    for (const connection of [queueRedis, eventsRedis, workerRedis]) connection.disconnect();
  });

  async function run(sendEmail: SendEmail) {
    worker = createWorker('email', createEmailProcessor({ sendEmail }), {
      connection: workerRedis,
      logger: silentLogger,
      prisma,
      concurrency: 1,
    });
    await worker.waitUntilReady();
    return queue.add('send-auth', payload, {
      jobId: 'send-auth-verify-email-t1',
      attempts: 3,
      backoff: { type: 'fixed', delay: 10 },
    });
  }

  it('retries a transient failure and then stores the email', async () => {
    const sendEmail = fakeSendEmail([new Error('database down')]);

    const job = await run(sendEmail);
    await waitForJobEvent(events, String(job.id), 'completed');

    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(await prisma.deadLetterJob.count()).toBe(0);
  });

  it('dead-letters a permanent failure after one attempt, without the token link', async () => {
    const sendEmail = fakeSendEmail([new InvalidRecipientError()]);

    const job = await run(sendEmail);
    await waitForJobEvent(events, String(job.id), 'failed');

    await vi.waitFor(
      async () => {
        const rows = await prisma.deadLetterJob.findMany();
        expect(rows).toHaveLength(1);
        expect(rows[0]?.attemptsMade).toBe(1);
        expect(JSON.stringify(rows[0]?.data)).not.toContain('secret-token-value');
      },
      { timeout: 3000, interval: 50 },
    );
    expect(sendEmail).toHaveBeenCalledOnce();
    await vi.waitFor(async () => {
      const failedJob = await queue.getJob(String(job.id));
      expect(JSON.stringify(failedJob?.data)).not.toContain('secret-token-value');
    });
  });
});

describe('worker log redaction', () => {
  it('never writes the token link', () => {
    const lines: string[] = [];
    const logger = pino(
      { redact: { paths: [...REDACT_PATHS], censor: '[redacted]' } },
      { write: (line: string) => lines.push(line) },
    );

    logger.info({ data: payload.data }, 'job data');
    logger.info({ job: { data: payload.data } }, 'nested');
    logger.info({ link: LINK }, 'flat');

    expect(lines.join('\n')).not.toContain('secret-token-value');
  });
});
