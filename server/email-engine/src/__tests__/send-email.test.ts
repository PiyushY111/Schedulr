import { describe, expect, it, vi } from 'vitest';

import { fixtures } from '@scheduler/email-templates';

import { CategoryMismatchError, InvalidRecipientError, TemplateDataError } from '../errors';
import type { EmailQueue } from '../ports';
import { templateRenderer } from '../renderer';
import { createSendEmail } from '../send-email';
import type { SendEmailDeps } from '../send-email';
import { createOutboxSweeper, SWEEP_GRACE_MS } from '../sweeper';

import { useHarness } from './harness';

const NOW = Date.UTC(2026, 9, 4, 10);
const sender = {
  fromEmail: 'bookings@mail.scheduler.test',
  fromName: 'Scheduler',
  domain: 'mail.scheduler.test',
};
const h = useHarness();

const engine = (overrides: Partial<SendEmailDeps> = {}) =>
  createSendEmail({
    store: h.store,
    queue: h.queue,
    renderer: templateRenderer,
    clock: { now: () => NOW },
    logger: h.logger,
    sender,
    ...overrides,
  });

const confirmation = {
  template: 'booking.confirmed.invitee',
  to: { email: 'sam@example.test', name: 'Sam Lee' },
  data: fixtures['booking.confirmed.invitee'],
  category: 'TRANSACTIONAL',
} as const;

describe('sendEmail', () => {
  it('stores one QUEUED message with one QUEUED event and enqueues one prioritised job', async () => {
    const result = await engine()({ ...confirmation, dedupeKey: 'booking:b1:confirmed:invitee' });

    const message = await h.prisma.emailMessage.findUniqueOrThrow({
      where: { id: result.messageId },
      include: { events: true },
    });
    const job = await h.bullQueue.getJob(`deliver_${result.messageId}`);
    expect(result).toEqual({ messageId: message.id, status: 'QUEUED', deduped: false });
    expect(message).toMatchObject({
      status: 'QUEUED',
      toEmail: 'sam@example.test',
      toName: 'Sam Lee',
      fromEmail: sender.fromEmail,
      subject: 'Confirmed: 30-minute intro with Asha Rao',
      category: 'TRANSACTIONAL',
      templateKey: 'booking.confirmed.invitee',
      messageIdHdr: `<${message.id}@mail.scheduler.test>`,
      nextAttemptAt: new Date(NOW),
    });
    expect(message.htmlBody).toContain('30-minute intro');
    expect(message.textBody).toContain('Reschedule or cancel');
    expect(message.events.map((event) => event.type)).toEqual(['QUEUED']);
    expect(job?.data).toEqual({ messageId: message.id });
    expect(job?.opts.priority).toBe(2);
  });

  it.each([
    ['account.reset-password', 'ACCOUNT', 1],
    ['booking.reminder', 'REMINDER', 3],
  ] as const)('gives %s (%s) priority %i', async (template, category, priority) => {
    const result = await engine()({
      template,
      to: { email: 'sam@example.test' },
      data: fixtures[template],
      category,
    });

    expect((await h.bullQueue.getJob(`deliver_${result.messageId}`))?.opts.priority).toBe(priority);
  });

  it('10 parallel sends with the same dedupe key → 1 row, 1 job, 9 deduped', async () => {
    const send = engine();

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        send({ ...confirmation, dedupeKey: 'booking:b1:confirmed:invitee' }),
      ),
    );

    expect(await h.prisma.emailMessage.count()).toBe(1);
    expect(await h.prisma.emailEvent.count()).toBe(1);
    expect(await h.bullQueue.getJobCountByTypes('prioritized', 'waiting', 'delayed')).toBe(1);
    expect(results.filter((result) => result.deduped)).toHaveLength(9);
    expect(new Set(results.map((result) => result.messageId)).size).toBe(1);
  });

  it('a sequential repeat with the same key returns the first message', async () => {
    const send = engine();
    const first = await send({ ...confirmation, dedupeKey: 'k' });

    const second = await send({ ...confirmation, dedupeKey: 'k' });

    expect(second).toEqual({ messageId: first.messageId, status: 'QUEUED', deduped: true });
  });

  it('rejects invalid template data and stores nothing', async () => {
    await expect(
      engine()({
        ...confirmation,
        data: { ...confirmation.data, manageUrl: 'http://evil.example/x' },
      }),
    ).rejects.toThrow(TemplateDataError);
    expect(await h.prisma.emailMessage.count()).toBe(0);
  });

  it('rejects a category that disagrees with the registry', async () => {
    await expect(engine()({ ...confirmation, category: 'REMINDER' })).rejects.toThrow(
      CategoryMismatchError,
    );
    expect(await h.prisma.emailMessage.count()).toBe(0);
  });

  it('rejects an invalid recipient', async () => {
    await expect(engine()({ ...confirmation, to: { email: 'not-an-address' } })).rejects.toThrow(
      InvalidRecipientError,
    );
  });

  it('stores a suppressed recipient as SUPPRESSED without enqueueing', async () => {
    await h.prisma.suppression.create({
      data: { email: 'SAM@example.test', scope: 'ALL', reason: 'HARD_BOUNCE' },
    });

    const result = await engine()(confirmation);

    const message = await h.prisma.emailMessage.findUniqueOrThrow({
      where: { id: result.messageId },
      include: { events: true },
    });
    expect(result).toMatchObject({ status: 'SUPPRESSED', deduped: false });
    expect(message.events.map((event) => event.type)).toEqual(['SUPPRESSED']);
    expect(message.nextAttemptAt).toBeNull();
    expect(await h.bullQueue.getJob(`deliver_${result.messageId}`)).toBeUndefined();
  });

  it('still sends account mail to an address that only unsubscribed', async () => {
    await h.prisma.suppression.create({
      data: { email: 'sam@example.test', scope: 'ALL', reason: 'UNSUBSCRIBE' },
    });

    const result = await engine()({
      template: 'account.reset-password',
      to: { email: 'sam@example.test' },
      data: fixtures['account.reset-password'],
      category: 'ACCOUNT',
    });

    expect(result.status).toBe('QUEUED');
  });

  it('after a reminder unsubscribe: reminders are SUPPRESSED, confirmations still queued', async () => {
    await h.prisma.suppression.create({
      data: { email: 'sam@example.test', scope: 'REMINDER', reason: 'UNSUBSCRIBE' },
    });

    const reminder = await engine()({
      template: 'booking.reminder',
      to: { email: 'Sam@Example.test' },
      data: fixtures['booking.reminder'],
      category: 'REMINDER',
    });
    const confirmed = await engine()(confirmation);

    expect(reminder.status).toBe('SUPPRESSED');
    expect(confirmed.status).toBe('QUEUED');
  });

  it('delays the job until sendAt', async () => {
    const result = await engine()({ ...confirmation, sendAt: new Date(NOW + 60_000) });

    const job = await h.bullQueue.getJob(`deliver_${result.messageId}`);
    expect(job?.opts.delay).toBe(60_000);
  });

  it('survives an enqueue failure: the message stays QUEUED and the sweeper enqueues it', async () => {
    const brokenQueue: EmailQueue = {
      enqueueDeliver: vi.fn().mockRejectedValue(new Error('Redis down')),
      hasPendingDelivery: vi.fn(),
    };

    const result = await engine({ queue: brokenQueue })(confirmation);

    expect(result.status).toBe('QUEUED');
    expect(h.logger.error).toHaveBeenCalledOnce();
    expect(await h.bullQueue.getJob(`deliver_${result.messageId}`)).toBeUndefined();

    const sweep = createOutboxSweeper({
      store: h.store,
      queue: h.queue,
      lock: { isHeld: () => Promise.resolve(false) },
      clock: { now: () => NOW + SWEEP_GRACE_MS },
      logger: h.logger,
    });
    expect(await sweep()).toEqual({ requeued: 1, recovered: 0 });
    expect(await h.bullQueue.getJob(`deliver_${result.messageId}`)).toBeDefined();
    const events = await h.prisma.emailEvent.findMany({ where: { messageId: result.messageId } });
    expect(events.map((event) => event.type).sort()).toEqual(['QUEUED', 'REQUEUED']);
  });

  it('stores sender name, Reply-To, the invite and a reminder unsubscribe token', async () => {
    const ics = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n';
    const invite = await engine()({
      ...confirmation,
      fromName: 'Asha Rao via Scheduler',
      replyTo: 'asha@example.net',
      calendar: { method: 'REQUEST', ics },
    });
    const reminder = await engine()({
      template: 'booking.reminder',
      to: { email: 'sam@example.test' },
      data: fixtures['booking.reminder'],
      category: 'REMINDER',
      unsubscribeToken: 'abc.def',
    });

    expect(
      await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: invite.messageId } }),
    ).toMatchObject({
      fromName: 'Asha Rao via Scheduler',
      replyTo: 'asha@example.net',
      icsMethod: 'REQUEST',
      icsBody: ics,
      unsubscribeToken: null,
    });
    expect(
      await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: reminder.messageId } }),
    ).toMatchObject({
      unsubscribeToken: 'abc.def',
    });
  });

  it('refuses an unsubscribe token on non-reminder mail', async () => {
    await expect(engine()({ ...confirmation, unsubscribeToken: 'abc.def' })).rejects.toThrow(
      TypeError,
    );
  });

  it('rethrows unexpected store errors', async () => {
    const failing = { ...h.store, insertMessage: vi.fn().mockRejectedValue(new Error('db down')) };

    await expect(engine({ store: failing })(confirmation)).rejects.toThrow('db down');
  });
});
