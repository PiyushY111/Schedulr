import type { Job, Queue, QueueEvents, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import { MailerError } from '@scheduler/email-engine';
import type { MailerPort, OutboundEmail } from '@scheduler/email-engine';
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

function fakeMailer(failures: MailerError[] = []): MailerPort & { sent: OutboundEmail[] } {
  const sent: OutboundEmail[] = [];
  const queue = [...failures];
  return {
    sent,
    send: (email) => {
      const failure = queue.shift();
      if (failure !== undefined) return Promise.reject(failure);
      sent.push(email);
      return Promise.resolve({ messageId: `<${String(sent.length)}@test>` });
    },
  };
}

describe('email processor (unit)', () => {
  it('renders and sends an auth email once, tagged auth, deduped by job id', async () => {
    const mailer = fakeMailer();
    const job = { id: 'send-auth-verify-email-t1', name: 'send-auth', data: payload } as Job;

    const result = await createEmailProcessor(mailer)(job, {
      prisma: {} as never,
      logger: silentLogger,
    });

    expect(result).toEqual({ messageId: '<1@test>' });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({
      to: 'jane@example.com',
      category: 'auth',
      dedupeKey: 'send-auth-verify-email-t1',
    });
    expect(mailer.sent[0]?.text).toContain(LINK);
  });

  it('ignores unknown job names', async () => {
    const job = { id: '1', name: 'mystery', data: {} } as Job;

    const result = await createEmailProcessor(fakeMailer())(job, {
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

  async function run(mailer: MailerPort) {
    worker = createWorker('email', createEmailProcessor(mailer), {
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

  it('retries a transient failure and then sends', async () => {
    const mailer = fakeMailer([new MailerError('relay down', { permanent: false })]);

    const job = await run(mailer);
    await waitForJobEvent(events, String(job.id), 'completed');

    expect(mailer.sent).toHaveLength(1);
    expect(await prisma.deadLetterJob.count()).toBe(0);
  });

  it('dead-letters a permanent failure after one attempt, without the token link', async () => {
    const mailer = fakeMailer([new MailerError('550 no such user', { permanent: true })]);

    const job = await run(mailer);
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
    expect(mailer.sent).toHaveLength(0);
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
