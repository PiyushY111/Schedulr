import { Queue, QueueEvents } from 'bullmq';
import type { Worker } from 'bullmq';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { enqueueDelivery, QUEUE_PREFIX, QueueName } from '@scheduler/jobs';
import type { EmailQueueLike } from '@scheduler/jobs';
import { buildEmailMessage } from '@scheduler/testing';

import type { Deliver } from '../outbound/deliver';
import { createDeliveryProcessor, createMailerWorker, delayUntil } from '../processor';
import { createMailerRepository } from '../repository';

import { DOMAIN, useMailerHarness } from './harness';

const h = useMailerHarness();
let worker: Worker | undefined;
let queue: Queue | undefined;
let events: QueueEvents | undefined;

afterEach(async () => {
  await worker?.close();
  await events?.close();
  await queue?.close();
  worker = undefined;
});

function start(deliver: Deliver) {
  queue = new Queue(QueueName.EMAIL_DELIVERY, {
    connection: h.redis.duplicate({ maxRetriesPerRequest: null }),
    prefix: QUEUE_PREFIX,
  });
  events = new QueueEvents(QueueName.EMAIL_DELIVERY, {
    connection: h.redis.duplicate({ maxRetriesPerRequest: null }),
    prefix: QUEUE_PREFIX,
  });
  worker = createMailerWorker({
    connection: h.redis.duplicate({ maxRetriesPerRequest: null }),
    concurrency: 2,
    deliver,
    store: h.store,
    clock: { now: () => h.now },
    repository: createMailerRepository(h.prisma),
    logger: pino({ level: 'silent' }),
  });
  return queue;
}

const queued = () =>
  h.prisma.emailMessage.create({
    data: buildEmailMessage({
      fromEmail: `notifications@${DOMAIN}`,
      toEmail: 'sam@example.org',
      nextAttemptAt: new Date(h.now),
    }),
  });

async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('condition not reached');
}

describe('mailer worker', () => {
  it('delivers a queued message: job completes, message SENT', async () => {
    await h.startSmtp();
    const message = await queued();
    const q = start(h.deliver());

    await enqueueDelivery(q as unknown as EmailQueueLike, message.id, { priority: 2 });
    await until(
      async () =>
        (await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } })).status ===
        'SENT',
    );

    await until(async () => (await q.getJob(`deliver_${message.id}`)) === undefined);
  });

  it('a deferred message keeps its job, moved to the delayed set until the retry time', async () => {
    // BullMQ delays against the real clock: a retry time computed from the fixed harness date
    // would already be past, and the job would run again at once instead of waiting.
    h.now = Date.now();
    await h.startSmtp({ script: () => ({ code: 451, message: '4.7.1 Greylisted' }) });
    const message = await queued();
    const q = start(h.deliver());

    await enqueueDelivery(q as unknown as EmailQueueLike, message.id, { priority: 2 });
    await until(
      async () => (await (await q.getJob(`deliver_${message.id}`))?.getState()) === 'delayed',
    );

    const job = await q.getJob(`deliver_${message.id}`);
    expect(job?.attemptsMade).toBe(0);
    expect(
      (await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } })).status,
    ).toBe('DEFERRED');
  });

  it('dead-letters a crashing job and marks its message FAILED', async () => {
    const message = await h.prisma.emailMessage.create({
      data: buildEmailMessage({ status: 'SENDING', nextAttemptAt: new Date(h.now) }),
    });
    const q = start(vi.fn<Deliver>().mockRejectedValue(new Error('database exploded')));

    await q.add(
      'deliver',
      { messageId: message.id },
      { jobId: `deliver_${message.id}`, attempts: 1 },
    );
    await until(async () => (await h.prisma.deadLetterJob.count()) === 1);
    await until(
      async () =>
        (await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } })).status ===
        'FAILED',
    );

    expect(await h.prisma.deadLetterJob.findFirstOrThrow()).toMatchObject({
      queue: 'email-delivery',
      failedReason: 'database exploded',
    });
  });
});

describe('delivery processor (unit)', () => {
  const job = (name: string, data: unknown) => ({ name, data, moveToDelayed: vi.fn() }) as never;

  it('rejects unknown jobs and bad payloads as unrecoverable', async () => {
    const process = createDeliveryProcessor({ deliver: vi.fn<Deliver>() });

    await expect(process(job('mystery', {}))).rejects.toThrow('Unknown email-delivery job');
    await expect(process(job('deliver', { messageId: 'nope' }))).rejects.toMatchObject({
      name: 'UnrecoverableError',
    });
  });

  it('hands inbound reports to the M5 handler', async () => {
    const inbound = vi.fn().mockResolvedValue({ kind: 'DSN' });
    const process = createDeliveryProcessor({ deliver: vi.fn<Deliver>(), inbound });
    const payload = {
      raw: 'x',
      rcpt: 'fbl@bounce.example.com',
      remoteIp: '203.0.113.1',
      receivedAt: '2026-10-04T10:00:00Z',
    };

    expect(await process(job('inbound', payload))).toEqual({ kind: 'DSN' });
    expect(inbound).toHaveBeenCalledWith(payload);
  });

  it('delays deferred and postponed results only', () => {
    expect(delayUntil({ status: 'DEFERRED', retryAt: 5 })).toBe(5);
    expect(delayUntil({ status: 'POSTPONED', until: 7 })).toBe(7);
    expect(delayUntil({ status: 'SENT' })).toBeNull();
  });
});

describe('graceful shutdown', () => {
  it('lets an in-flight SMTP session finish before the worker closes', async () => {
    await h.startSmtp({ dataDelayMs: 500 });
    const message = await queued();
    const q = start(h.deliver());

    await enqueueDelivery(q as unknown as EmailQueueLike, message.id, { priority: 2 });
    await until(
      async () =>
        (await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } })).status ===
        'SENDING',
    );
    await worker?.close();

    expect(
      (await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } })).status,
    ).toBe('SENT');
    expect(h.smtp.received).toHaveLength(1);
  });
});
