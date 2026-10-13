import { describe, expect, it } from 'vitest';

import { buildEmailMessage } from '@scheduler/testing';

import { DedupeConflictError } from '../errors';
import type { NewMessage } from '../ports';
import { transition } from '../state-machine';

import { useHarness } from './harness';

const NOW = Date.UTC(2026, 9, 4, 10);
const h = useHarness();
const clock = { now: () => NOW };

const newMessage = (overrides: Partial<NewMessage> = {}): NewMessage => ({
  id: crypto.randomUUID(),
  messageIdHdr: `<${crypto.randomUUID()}@mail.test>`,
  toEmail: 'sam@example.test',
  toName: null,
  fromEmail: 'bookings@mail.test',
  fromName: null,
  replyTo: null,
  subject: 'Hi',
  category: 'TRANSACTIONAL',
  templateKey: 'raw',
  dedupeKey: null,
  status: 'QUEUED',
  nextAttemptAt: NOW,
  htmlBody: '<p>Hi</p>',
  textBody: 'Hi',
  icsMethod: null,
  icsBody: null,
  unsubscribeToken: null,
  bookingId: null,
  resentFromId: null,
  providerGroup: 'other',
  ...overrides,
});

const createAt = (status: 'QUEUED' | 'SENDING' | 'DEFERRED' | 'SENT', at: number) =>
  h.prisma.emailMessage.create({
    data: buildEmailMessage({ status, nextAttemptAt: new Date(at), updatedAt: new Date(at) }),
  });

describe('prisma email store', () => {
  it('inserts the message and its first event together', async () => {
    const ref = await h.store.insertMessage(newMessage(), {
      type: 'QUEUED',
      detail: { via: 'test' },
    });

    const events = await h.prisma.emailEvent.findMany({ where: { messageId: ref.id } });
    expect(ref.status).toBe('QUEUED');
    expect(events).toMatchObject([{ type: 'QUEUED', detail: { via: 'test' } }]);
  });

  it('stores the tracking flag and the click targets with the message (Phase 10 M8)', async () => {
    const links = [
      { index: 0, url: 'https://meet.google.com/abc-defg-hij' },
      { index: 1, url: 'https://example.org/docs?a=1&b=2' },
    ];

    const ref = await h.store.insertMessage(newMessage({ trackingEnabled: true, links }), {
      type: 'QUEUED',
    });

    const row = await h.prisma.emailMessage.findUniqueOrThrow({
      where: { id: ref.id },
      select: { trackingEnabled: true, links: { orderBy: { index: 'asc' } } },
    });
    expect(row.trackingEnabled).toBe(true);
    expect(row.links.map(({ index, url }) => ({ index, url }))).toEqual(links);
  });

  it('stores a resend link and the raw headers of a sent message (Phase 10 M6)', async () => {
    const { store } = h;
    const original = await store.insertMessage(newMessage(), { type: 'QUEUED' });
    const resend = await store.insertMessage(newMessage({ resentFromId: original.id }), {
      type: 'QUEUED',
    });

    await store.saveRawHeaders(resend.id, 'Subject: Hi\r\nMessage-ID: <x@mail.test>');

    const row = await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: resend.id } });
    expect(row.resentFromId).toBe(original.id);
    expect(row.rawHeaders).toBe('Subject: Hi\r\nMessage-ID: <x@mail.test>');
  });

  it('reports a dedupe-key clash as DedupeConflictError', async () => {
    await h.store.insertMessage(newMessage({ dedupeKey: 'k1' }), { type: 'QUEUED' });

    await expect(
      h.store.insertMessage(newMessage({ dedupeKey: 'k1' }), { type: 'QUEUED' }),
    ).rejects.toThrow(DedupeConflictError);
  });

  it('passes other errors through', async () => {
    const first = newMessage();
    await h.store.insertMessage(first, { type: 'QUEUED' });

    const error = await h.store
      .insertMessage(newMessage({ id: first.id, dedupeKey: 'other' }), { type: 'QUEUED' })
      .catch((caught: unknown) => caught);

    expect(error).not.toBeInstanceOf(DedupeConflictError);
  });

  it('transition is compare-and-set: of two concurrent QUEUED→SENDING, exactly one wins', async () => {
    const ref = await h.store.insertMessage(newMessage(), { type: 'QUEUED' });

    const results = await Promise.all([
      transition({ store: h.store, clock }, ref.id, ['QUEUED'], 'SENDING'),
      transition({ store: h.store, clock }, ref.id, ['QUEUED'], 'SENDING'),
    ]);

    expect(results.sort()).toEqual([false, true]);
    expect(await h.prisma.emailEvent.count({ where: { messageId: ref.id, type: 'SENDING' } })).toBe(
      1,
    );
  });

  it('transition sets the patch and updatedAt explicitly (updateMany skips @updatedAt)', async () => {
    const ref = await h.store.insertMessage(newMessage(), { type: 'QUEUED' });
    const later = NOW + 5_000;

    await h.store.transition({
      id: ref.id,
      from: ['QUEUED'],
      to: 'SENDING',
      at: later,
      event: { type: 'SENDING' },
      patch: {
        attempts: 1,
        firstAttemptAt: later,
        nextAttemptAt: null,
        sentAt: null,
        lastResponse: '250 OK',
        mxHost: 'mx.example.test',
      },
    });

    expect(await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: ref.id } })).toMatchObject({
      status: 'SENDING',
      attempts: 1,
      firstAttemptAt: new Date(later),
      nextAttemptAt: null,
      lastResponse: '250 OK',
      mxHost: 'mx.example.test',
      updatedAt: new Date(later),
    });
  });

  it('appends timeline events without changing the status', async () => {
    const ref = await h.store.insertMessage(newMessage(), { type: 'QUEUED' });

    await h.store.appendEvent(ref.id, { type: 'THROTTLED' }, NOW);

    expect(await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: ref.id } })).toMatchObject({
      status: 'QUEUED',
    });
    expect(await h.prisma.emailEvent.count({ where: { type: 'THROTTLED' } })).toBe(1);
  });

  it('saves, finds (case-insensitively) and deletes suppressions', async () => {
    await h.store.saveSuppression({
      email: 'Ada@Example.test',
      scope: 'ALL',
      reason: 'UNSUBSCRIBE',
    });
    await h.store.saveSuppression({
      email: 'ada@example.test',
      scope: 'ALL',
      reason: 'HARD_BOUNCE',
      detail: { smtpCode: 550 },
    });

    expect(await h.store.findSuppressions('ADA@example.test')).toMatchObject([
      { scope: 'ALL', reason: 'HARD_BOUNCE' },
    ]);
    expect(await h.store.deleteSuppression('ada@example.test', 'ALL')).toBe(true);
    expect(await h.store.deleteSuppression('ada@example.test', 'ALL')).toBe(false);
  });

  it('finds due QUEUED/DEFERRED messages oldest first, and stuck SENDING ones', async () => {
    const old = await createAt('DEFERRED', NOW - 120_000);
    const due = await createAt('QUEUED', NOW - 90_000);
    await createAt('QUEUED', NOW);
    await createAt('SENT', NOW - 120_000);
    const stuck = await createAt('SENDING', NOW - 11 * 60_000);
    await createAt('SENDING', NOW - 60_000);

    const found = await h.store.findDue(NOW - 60_000, 10);
    const stuckFound = await h.store.findStuckSending(NOW - 10 * 60_000, 10);

    expect(found.map((message) => message.id)).toEqual([old.id, due.id]);
    expect(found[0]).toMatchObject({ status: 'DEFERRED', category: 'TRANSACTIONAL' });
    expect(stuckFound.map((message) => message.id)).toEqual([stuck.id]);
  });
});
