import { readFileSync } from 'node:fs';

import { Queue } from 'bullmq';
import type { Worker } from 'bullmq';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';

import { enqueueInbound, QUEUE_PREFIX, QueueName } from '@scheduler/jobs';
import type { EmailQueueLike } from '@scheduler/jobs';
import {
  buildEmailMessage,
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
} from '@scheduler/testing';

import { DOMAIN, useMailerHarness, VERP_SECRET } from '../../__tests__/harness';
import { createSmtpPool } from '../../outbound/smtp-pool';
import { createRelayTransport } from '../../outbound/transport';
import { createMailerWorker } from '../../processor';
import { createMailerRepository } from '../../repository';
import { createInboundHandler, createInboundRateLimit } from '../inbound-processor';
import { createBounceListener } from '../smtp-listener';

const h = useMailerHarness();
const logger = pino({ level: 'silent' });
const closers: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 150; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('condition not reached in time');
}

async function startInboundPipeline() {
  const queue = new Queue(QueueName.EMAIL_DELIVERY, {
    connection: h.redis.duplicate({ maxRetriesPerRequest: null }),
    prefix: QUEUE_PREFIX,
  });
  closers.push(() => queue.close());
  const returnPathDomains = () => Promise.resolve(new Set([`bounce.${DOMAIN}`]));
  const worker: Worker = createMailerWorker({
    connection: h.redis.duplicate({ maxRetriesPerRequest: null }),
    concurrency: 2,
    deliver: h.deliver(),
    inbound: createInboundHandler({
      store: h.store,
      clock: { now: () => h.now },
      verpSecret: VERP_SECRET,
      returnPathDomains,
      logger,
    }),
    store: h.store,
    clock: { now: () => h.now },
    repository: createMailerRepository(h.prisma),
    logger,
  });
  closers.push(() => worker.close());
  const listener = createBounceListener({
    port: 0,
    host: '127.0.0.1',
    name: 'mail.example.com',
    verpSecret: VERP_SECRET,
    returnPathDomains,
    allowMessage: createInboundRateLimit({ redis: h.redis, now: () => h.now }),
    enqueue: (payload) => enqueueInbound(queue as unknown as EmailQueueLike, payload),
    now: () => h.now,
    logger,
  });
  const port = await listener.listen();
  closers.push(listener.close);
  return port;
}

/** A remote MTA bouncing our message: SMTP to the listener, RCPT = the VERP it received. */
async function bounceBack(port: number, rcpt: string, messageIdHdr: string, messageId: string) {
  const pool = createSmtpPool({ maxPerHost: 1 });
  const dsn = readFileSync(
    new URL(
      '../../../../../packages/email-engine/src/bounce/__fixtures__/postfix-dsn.eml',
      import.meta.url,
    ),
    'latin1',
  )
    .replaceAll('{VERP}', rcpt)
    .replaceAll('{MSGID}', messageIdHdr)
    .replaceAll('{XID}', messageId);
  const relay = createRelayTransport({
    pool,
    host: '127.0.0.1',
    port,
    secure: false,
    heloName: 'mx.example.org',
  });
  const result = await relay.deliver({
    envelopeFrom: '',
    recipient: rcpt,
    raw: Buffer.from(dsn, 'latin1'),
  });
  pool.close();
  return result;
}

describe('asynchronous bounce, end to end', () => {
  it('a DSN for a sent message: BOUNCED, suppressed and the booking flagged within seconds; a repeat is a no-op', async () => {
    await h.startSmtp();
    const { user } = await createOwner(h.prisma);
    const eventType = await createEventType(h.prisma, user.id);
    const booking = await createBooking(h.prisma, { hostId: user.id, eventTypeId: eventType.id });
    const attendee = await createAttendee(h.prisma, booking.id, { email: 'sam@example.org' });
    const message = await h.prisma.emailMessage.create({
      data: buildEmailMessage({
        fromEmail: `notifications@${DOMAIN}`,
        toEmail: attendee.email,
        bookingId: booking.id,
        nextAttemptAt: new Date(h.now),
      }),
    });
    expect(await h.deliver()(message.id)).toEqual({ status: 'SENT' });
    const verp = h.smtp.received[0]?.mailFrom ?? '';
    const port = await startInboundPipeline();

    expect(await bounceBack(port, verp, message.messageIdHdr, message.id)).toMatchObject({
      result: { code: 250 },
    });
    await until(
      async () =>
        (await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } })).status ===
        'BOUNCED',
    );

    expect(await h.prisma.suppression.findMany()).toMatchObject([
      { email: 'sam@example.org', reason: 'HARD_BOUNCE' },
    ]);
    expect(
      (await h.prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).emailIssue,
    ).toBe('BOUNCED');

    await bounceBack(port, verp, message.messageIdHdr, message.id);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await h.prisma.suppression.count()).toBe(1);
    expect(
      await h.prisma.emailEvent.count({ where: { messageId: message.id, type: 'BOUNCED_ASYNC' } }),
    ).toBe(1);
  });
});
