import { performance } from 'node:perf_hooks';

import { dkimVerify } from 'mailauth';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';

import type { Prisma } from '@scheduler/db';
import { createSendEmail, decodeVerp, templateRenderer } from '@scheduler/email-engine';
import {
  buildEmailMessage,
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
} from '@scheduler/testing';

import { stubDkimResolver } from '../dkim/__tests__/test-keys';
import type { ResolveMx } from '../outbound/mx-resolver';

import { DOMAIN, SELECTOR, useMailerHarness, VERP_SECRET } from './harness';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const h = useMailerHarness();

const queue = (overrides: Partial<Prisma.EmailMessageUncheckedCreateInput> = {}) =>
  h.prisma.emailMessage.create({
    data: buildEmailMessage({
      fromEmail: `notifications@${DOMAIN}`,
      toEmail: 'sam@example.org',
      nextAttemptAt: new Date(h.now),
      ...overrides,
    }),
  });

const reload = (id: string) =>
  h.prisma.emailMessage.findUniqueOrThrow({
    where: { id },
    include: { events: { orderBy: { createdAt: 'asc' } } },
  });
const timeline = async (id: string) => (await reload(id)).events.map((event) => event.type);

async function withBooking() {
  const { user } = await createOwner(h.prisma);
  const eventType = await createEventType(h.prisma, user.id);
  const booking = await createBooking(h.prisma, { hostId: user.id, eventTypeId: eventType.id });
  const attendee = await createAttendee(h.prisma, booking.id);
  return { booking, attendee };
}

describe('deliver: 250', () => {
  it('sends: SENT, DKIM-signed for the From domain, VERP envelope sender', async () => {
    await h.startSmtp();
    const message = await queue();

    expect(await h.deliver()(message.id)).toEqual({ status: 'SENT' });

    const row = await reload(message.id);
    expect(row).toMatchObject({
      status: 'SENT',
      attempts: 1,
      sentAt: new Date(h.now),
      mxHost: '127.0.0.1',
      // Phase 10 M7: a custom domain on an unknown MX stays in the "other" group.
      providerGroup: 'other',
    });
    expect(row.events.map((event) => event.type)).toEqual(['SENDING', 'SENT']);
    expect(row.events[1]?.detail).toMatchObject({ smtpCode: 250, tls: false });

    const [received] = h.smtp.received;
    expect(decodeVerp(received?.mailFrom ?? '', `bounce.${DOMAIN}`, VERP_SECRET)).toBe(message.id);
    const verified = await dkimVerify(received?.raw ?? Buffer.alloc(0), {
      resolver: stubDkimResolver({
        [`${SELECTOR}._domainkey.${DOMAIN}`]: { key: h.key, type: 'rsa' },
      }),
    });
    expect(verified.results.map((result) => [result.status.result, result.signingDomain])).toEqual([
      ['pass', DOMAIN],
    ]);
    expect(received?.raw.toString()).toContain(`Message-ID: ${message.messageIdHdr}`);
  });

  it('stores the signed headers for the message log, never the body (Phase 10 M6)', async () => {
    await h.startSmtp();
    // A body that cannot also appear in a header (the default text repeats the subject).
    const body = 'Body text only: see you on Tuesday';
    const message = await queue({ textBody: body, htmlBody: `<p>${body}</p>` });

    await h.deliver()(message.id);

    const row = await reload(message.id);
    expect(row.rawHeaders).toContain(`Message-ID: ${message.messageIdHdr}`);
    expect(row.rawHeaders).toContain('DKIM-Signature:');
    expect(row.rawHeaders).not.toContain(body);
  });

  it('uses STARTTLS when offered and records it', async () => {
    await h.startSmtp({ tls: true });
    const message = await queue();

    await h.deliver()(message.id);

    expect((await reload(message.id)).events[1]?.detail).toMatchObject({
      tls: true,
      tlsAuthorized: false,
    });
  });
});

describe('deliver: temporary failures', () => {
  it('421 → DEFERRED, retry in ≈5 min', async () => {
    await h.startSmtp({ script: () => ({ code: 421, message: '4.7.0 Try again later' }) });
    const message = await queue();

    expect(await h.deliver()(message.id)).toEqual({
      status: 'DEFERRED',
      retryAt: h.now + 5 * MINUTE,
    });

    expect(await reload(message.id)).toMatchObject({
      status: 'DEFERRED',
      attempts: 1,
      nextAttemptAt: new Date(h.now + 5 * MINUTE),
      lastResponse: expect.stringContaining('421') as string,
    });
  });

  it('450 then 250 → SENT on the second attempt with the same Message-ID', async () => {
    const replies = [{ code: 450, message: '4.2.1 Mailbox busy' }];
    await h.startSmtp({ script: () => replies.shift() ?? { code: 250, message: 'OK' } });
    const message = await queue();
    const deliver = h.deliver();

    await deliver(message.id);
    h.now += 5 * MINUTE;
    expect(await deliver(message.id)).toEqual({ status: 'SENT' });

    expect(await reload(message.id)).toMatchObject({
      status: 'SENT',
      attempts: 2,
      firstAttemptAt: new Date(h.now - 5 * MINUTE),
    });
    expect(await timeline(message.id)).toEqual(['SENDING', 'DEFERRED', 'SENDING', 'SENT']);
    expect(h.smtp.received).toHaveLength(1);
    expect(h.smtp.received[0]?.raw.toString()).toContain(`Message-ID: ${message.messageIdHdr}`);
  });

  it('a connection dropped mid-DATA → DEFERRED, not SENT', async () => {
    await h.startSmtp({ script: () => 'drop' });
    const message = await queue();

    expect(await h.deliver()(message.id)).toMatchObject({ status: 'DEFERRED' });
  });

  it('gives up after 72 h → FAILED and flags the booking', async () => {
    await h.startSmtp({ script: () => ({ code: 451, message: '4.7.1 Greylisted' }) });
    const { booking, attendee } = await withBooking();
    const message = await queue({
      status: 'DEFERRED',
      attempts: 9,
      firstAttemptAt: new Date(h.now - 70 * HOUR),
      toEmail: attendee.email,
      bookingId: booking.id,
    });

    expect(await h.deliver()(message.id)).toEqual({ status: 'FAILED' });

    expect((await reload(message.id)).events.at(-1)?.detail).toMatchObject({ reason: 'expired' });
    expect(
      (await h.prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).emailIssue,
    ).toBe('FAILED');
  });
});

describe('deliver: bounces', () => {
  it('550 5.1.1 → BOUNCED, suppressed, booking flagged', async () => {
    await h.startSmtp({ rcpt: () => ({ code: 550, message: '5.1.1 User unknown' }) });
    const { booking, attendee } = await withBooking();
    const message = await queue({ toEmail: attendee.email, bookingId: booking.id });

    expect(await h.deliver()(message.id)).toEqual({ status: 'BOUNCED' });

    expect(await timeline(message.id)).toEqual(['SENDING', 'BOUNCED_SYNC']);
    expect(await h.prisma.suppression.findMany()).toMatchObject([
      { email: attendee.email, scope: 'ALL', reason: 'HARD_BOUNCE', sourceMessageId: message.id },
    ]);
    expect(
      (await h.prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).emailIssue,
    ).toBe('BOUNCED');
  });

  it('M9 regression: suppresses within seconds, then the next send is SUPPRESSED without SMTP', async () => {
    const SUPPRESSION_BUDGET_MS = 5_000;
    await h.startSmtp({ rcpt: () => ({ code: 550, message: '5.1.1 User unknown' }) });
    const started = performance.now();
    const message = await queue({ toEmail: 'gone@example.org' });

    await h.deliver()(message.id);

    expect(await h.prisma.suppression.count({ where: { email: 'gone@example.org' } })).toBe(1);
    expect(performance.now() - started).toBeLessThan(SUPPRESSION_BUDGET_MS);

    const connectionsAfterBounce = h.smtp.connections();
    const enqueued: string[] = [];
    const sendEmail = createSendEmail({
      store: h.store,
      queue: {
        enqueueDeliver: (id) => {
          enqueued.push(id);
          return Promise.resolve();
        },
        hasPendingDelivery: () => Promise.resolve(false),
      },
      renderer: templateRenderer,
      clock: { now: () => h.now },
      logger: pino({ level: 'silent' }),
      sender: { fromEmail: `notifications@${DOMAIN}`, fromName: 'Schedulr', domain: DOMAIN },
    });

    const second = await sendEmail({
      template: 'account.password-changed',
      to: { email: 'gone@example.org' },
      data: { name: 'Sam' },
      category: 'ACCOUNT',
    });

    expect(second.status).toBe('SUPPRESSED');
    expect(await timeline(second.messageId)).toEqual(['SUPPRESSED']);
    expect(enqueued).toEqual([]);
    expect(h.smtp.connections()).toBe(connectionsAfterBounce);
  });

  it('550 5.7.1 → BOUNCED, no suppression, policy alert recorded', async () => {
    await h.startSmtp({ script: () => ({ code: 550, message: '5.7.1 Message rejected as spam' }) });
    const message = await queue();

    expect(await h.deliver()(message.id)).toEqual({ status: 'BOUNCED' });

    expect(await h.prisma.suppression.count()).toBe(0);
    expect((await reload(message.id)).events.at(-1)?.detail).toMatchObject({
      bounce: 'policy',
      alert: 'policy',
      enhancedStatus: '5.7.1',
    });
  });
});

describe('deliver: guards', () => {
  it('two deliveries of the same message at once → exactly one DATA', async () => {
    await h.startSmtp({ dataDelayMs: 200 });
    const message = await queue();
    const deliver = h.deliver();

    const results = await Promise.all([deliver(message.id), deliver(message.id)]);

    expect(h.smtp.received).toHaveLength(1);
    expect(results.map((result) => result.status).sort()).toEqual(['SENT', 'skipped']);
  });

  it('re-checks suppression at delivery → SUPPRESSED, nothing sent', async () => {
    await h.startSmtp();
    const message = await queue();
    await h.prisma.suppression.create({
      data: { email: 'sam@example.org', scope: 'ALL', reason: 'MANUAL' },
    });

    expect(await h.deliver()(message.id)).toEqual({ status: 'SUPPRESSED' });
    expect(h.smtp.received).toEqual([]);
  });

  it('cancels a reminder for a cancelled booking', async () => {
    await h.startSmtp();
    const { booking, attendee } = await withBooking();
    await h.prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'CANCELLED', cancelledAt: new Date(h.now), cancelledBy: 'owner' },
    });
    const reminder = await queue({
      category: 'REMINDER',
      templateKey: 'booking.reminder',
      toEmail: attendee.email,
      bookingId: booking.id,
    });
    const cancellation = await queue({
      templateKey: 'booking.cancelled',
      toEmail: attendee.email,
      bookingId: booking.id,
    });

    expect(await h.deliver()(reminder.id)).toEqual({ status: 'CANCELLED' });
    expect(await h.deliver()(cancellation.id)).toEqual({ status: 'SENT' });
  });

  it('skips missing and already-handled messages', async () => {
    await h.startSmtp();
    const sent = await queue({ status: 'SENT' });

    expect(await h.deliver()(sent.id)).toEqual({ status: 'skipped', reason: 'not-due' });
    expect(await h.deliver()('00000000-0000-4000-8000-000000000000')).toEqual({
      status: 'skipped',
      reason: 'missing',
    });
  });

  it('a message that cannot be built → FAILED (local), nothing sent', async () => {
    await h.startSmtp();
    const message = await queue({
      icsMethod: 'CANCEL',
      icsBody: 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR',
    });

    expect(await h.deliver()(message.id)).toEqual({ status: 'FAILED' });
    expect((await reload(message.id)).events.at(-1)?.detail).toMatchObject({ reason: 'local' });
  });
});

describe('deliver: throttle and warm-up', () => {
  it('the 21st google message in a minute is postponed; attempts unchanged', async () => {
    await h.startSmtp();
    const deliver = h.deliver();
    for (let i = 0; i < 20; i += 1) {
      const message = await queue({ toEmail: `user${String(i)}@gmail.com` });
      expect((await deliver(message.id)).status).toBe('SENT');
    }
    const extra = await queue({ toEmail: 'late@gmail.com' });

    const result = await deliver(extra.id);

    expect(result.status).toBe('POSTPONED');
    expect(await reload(extra.id)).toMatchObject({ status: 'QUEUED', attempts: 0 });
    expect(await timeline(extra.id)).toEqual(['THROTTLED']);
  });

  it('warm-up day 1: the 51st transactional is deferred to tomorrow; account mail still goes', async () => {
    await h.startSmtp();
    await h.prisma.emailDomain.update({
      where: { domain: DOMAIN },
      data: { warmupStartedAt: new Date(h.now) },
    });
    // Phase 10 M10: counters are per provider group (`other` for this recipient's domain).
    await h.redis.set('warmup:example.com:other:2026-10-04', '50');
    const transactional = await queue();
    const account = await queue({
      category: 'ACCOUNT',
      templateKey: 'account.reset-password',
      toEmail: 'owner@example.org',
    });
    const deliver = h.deliver({ warmupEnabled: true });

    expect(await deliver(transactional.id)).toEqual({
      status: 'POSTPONED',
      until: Date.UTC(2026, 9, 5, 0, 5),
    });
    expect(await deliver(account.id)).toEqual({ status: 'SENT' });
    // The deferred one gave its slot back; the account mail is never held back but still counts
    // toward the day's volume (providers judge reputation on everything sent): 50 → 51.
    expect(await h.redis.get('warmup:example.com:other:2026-10-04')).toBe('51');
  });

  it('warm-up reserve: a digest waits at 80 % of the cap while a confirmation still goes', async () => {
    await h.startSmtp();
    await h.prisma.emailDomain.update({
      where: { domain: DOMAIN },
      data: { warmupStartedAt: new Date(h.now) },
    });
    await h.redis.set('warmup:example.com:other:2026-10-04', '40');
    const digest = await queue({ category: 'DIGEST', templateKey: 'digest.agenda' });
    const confirmation = await queue();
    const deliver = h.deliver({ warmupEnabled: true });

    expect(await deliver(digest.id)).toMatchObject({ status: 'POSTPONED' });
    expect((await reload(digest.id)).events.at(-1)?.detail).toMatchObject({
      reason: 'warmup_reserve',
    });
    expect(await deliver(confirmation.id)).toEqual({ status: 'SENT' });
  });
});

describe('deliver: DNS outcomes', () => {
  const byDomain: ResolveMx = (domain) =>
    Promise.resolve(domain === 'null.example' ? { kind: 'null-mx' } : { kind: 'nxdomain' });

  it('null MX → FAILED, never retried', async () => {
    await h.startSmtp();
    const message = await queue({ toEmail: 'a@null.example' });

    expect(await h.deliver({}, byDomain)(message.id)).toEqual({ status: 'FAILED' });
    expect((await reload(message.id)).events.at(-1)?.detail).toMatchObject({ reason: 'null_mx' });
  });

  it('NXDOMAIN → hard bounce (5.1.2) and suppression', async () => {
    await h.startSmtp();
    const message = await queue({ toEmail: 'b@nx.example' });

    expect(await h.deliver({}, byDomain)(message.id)).toEqual({ status: 'BOUNCED' });
    expect(await h.prisma.suppression.count()).toBe(1);
  });
});
