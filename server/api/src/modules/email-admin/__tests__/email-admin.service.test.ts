import { describe, expect, it, vi } from 'vitest';

import { ConflictError, NotFoundError, ValidationError } from '../../../lib/errors';
import { decodeLogCursor, encodeLogCursor } from '../cursor';
import type { MessageDetailRow, MessageListRow, MessagesRepository } from '../messages.repository';
import { createMessagesService } from '../messages.service';
import type { SuppressionsRepository } from '../suppressions.repository';
import { createSuppressionsService } from '../suppressions.service';
import { createTestSendService } from '../test-send.service';

const MESSAGE = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const OWNER = '11111111-1111-4111-8111-111111111111';
const at = (iso: string) => new Date(iso);

const listRow = (id: string, createdAt: string): MessageListRow => ({
  id,
  toEmail: 'sam@example.test',
  toName: 'Sam Lee',
  subject: 'Confirmed: Intro',
  category: 'TRANSACTIONAL',
  status: 'SENT',
  templateKey: 'booking.confirmed.invitee',
  createdAt: at(createdAt),
  sentAt: at(createdAt),
  bookingId: null,
  resentFromId: null,
  lastEvent: { type: 'SENT', createdAt: at(createdAt), detail: { response: '250 OK' } },
});

const detailRow = (overrides: Partial<MessageDetailRow> = {}): MessageDetailRow => ({
  ...listRow(MESSAGE, '2026-10-12T09:00:00.000Z'),
  fromEmail: 'bookings@mail.test',
  fromName: null,
  replyTo: null,
  messageIdHdr: `<${MESSAGE}@mail.test>`,
  attempts: 1,
  mxHost: 'mx.example.test',
  lastResponse: '250 OK',
  htmlBody: '<p>Hi</p>',
  textBody: 'Hi',
  bodyPurgedAt: null,
  hasHeaders: true,
  trackingEnabled: false,
  bookingUid: null,
  resends: [],
  events: [
    {
      id: 'e2',
      type: 'SENT',
      createdAt: at('2026-10-12T09:00:05.000Z'),
      detail: { smtpCode: 250 },
    },
    { id: 'e1', type: 'QUEUED', createdAt: at('2026-10-12T09:00:00.000Z'), detail: null },
  ],
  ...overrides,
});

function messages(overrides: Partial<MessagesRepository> = {}) {
  const repository: MessagesRepository = {
    list: vi.fn(() => Promise.resolve([])),
    find: vi.fn(() => Promise.resolve(detailRow())),
    headers: vi.fn(() => Promise.resolve('Subject: Hi')),
    resendSource: vi.fn(() =>
      Promise.resolve({
        toEmail: 'sam@example.test',
        category: 'TRANSACTIONAL' as const,
        bodyPurged: false,
        resends: 1,
      }),
    ),
    suppressionsFor: vi.fn(() => Promise.resolve([])),
    ...overrides,
  };
  const enqueueResend = vi.fn(() => Promise.resolve());
  return {
    service: createMessagesService({ repository, enqueueResend }),
    repository,
    enqueueResend,
  };
}

describe('message log list (Phase 10 M6)', () => {
  it('pages newest first with a keyset cursor of the last row', async () => {
    const rows = [
      listRow('a1111111-1111-4111-8111-111111111111', '2026-10-12T10:00:00.000Z'),
      listRow('b2222222-2222-4222-8222-222222222222', '2026-10-12T09:00:00.000Z'),
      listRow('c3333333-3333-4333-8333-333333333333', '2026-10-12T08:00:00.000Z'),
    ];
    const { service, repository } = messages({ list: vi.fn(() => Promise.resolve(rows)) });

    const page = await service.list({ limit: 2 });

    expect(repository.list).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 3, after: null }),
    );
    expect(page.items.map((item) => item.id)).toEqual([rows[0]?.id, rows[1]?.id]);
    expect(decodeLogCursor(page.nextCursor ?? '')).toEqual({
      createdAt: '2026-10-12T09:00:00.000Z',
      id: rows[1]?.id,
    });
  });

  it('continues after the cursor and stops when no rows are left', async () => {
    const { service, repository } = messages();
    const cursor = encodeLogCursor({ createdAt: '2026-10-12T09:00:00.000Z', id: MESSAGE });

    const page = await service.list({ limit: 50, cursor, status: ['BOUNCED'], q: 'sam' });

    expect(repository.list).toHaveBeenCalledWith({
      limit: 51,
      after: { createdAt: '2026-10-12T09:00:00.000Z', id: MESSAGE },
      status: ['BOUNCED'],
      q: 'sam',
    });
    expect(page).toEqual({ items: [], nextCursor: null });
  });

  it('refuses a cursor it did not make', async () => {
    const { service } = messages();

    await expect(service.list({ limit: 50, cursor: 'garbage' })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('summarises the last event for the row', async () => {
    const { service } = messages({
      list: vi.fn(() => Promise.resolve([listRow(MESSAGE, '2026-10-12T09:00:00.000Z')])),
    });

    const page = await service.list({ limit: 50 });

    expect(page.items[0]?.lastEvent).toEqual({
      type: 'SENT',
      at: '2026-10-12T09:00:00.000Z',
      summary: '250 OK',
    });
  });
});

describe('message detail', () => {
  it('returns the timeline oldest first', async () => {
    const { service } = messages();

    const detail = await service.detail(MESSAGE);

    expect(detail.events.map((event) => event.type)).toEqual(['QUEUED', 'SENT']);
    expect(detail.html).toBe('<p>Hi</p>');
  });

  it('leaves out a purged body and says when', async () => {
    const { service } = messages({
      find: vi.fn(() =>
        Promise.resolve(
          detailRow({
            htmlBody: null,
            textBody: null,
            bodyPurgedAt: at('2026-10-13T00:00:00.000Z'),
          }),
        ),
      ),
    });

    const detail = await service.detail(MESSAGE);

    expect(detail).toMatchObject({
      html: null,
      text: null,
      bodyPurgedAt: '2026-10-13T00:00:00.000Z',
    });
  });

  it('404s an unknown message and one without recorded headers', async () => {
    const { service } = messages({
      find: vi.fn(() => Promise.resolve(null)),
      headers: vi.fn(() => Promise.resolve(null)),
    });

    await expect(service.detail(MESSAGE)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.headers(MESSAGE)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('resend', () => {
  it('queues resend number n+1 of the message', async () => {
    const { service, enqueueResend } = messages();

    expect(await service.resend(MESSAGE)).toEqual({ queued: true, n: 2 });
    expect(enqueueResend).toHaveBeenCalledWith({ messageId: MESSAGE, n: 2 });
  });

  it('refuses a suppressed recipient with the reason (409)', async () => {
    const { service, enqueueResend } = messages({
      suppressionsFor: vi.fn(() =>
        Promise.resolve([
          { email: 'sam@example.test', scope: 'ALL' as const, reason: 'HARD_BOUNCE' as const },
        ]),
      ),
    });

    const error = await service.resend(MESSAGE).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).details).toEqual({
      reason: 'suppressed',
      suppression: 'HARD_BOUNCE',
    });
    expect(enqueueResend).not.toHaveBeenCalled();
  });

  it('a reminder unsubscribe does not block resending a transactional email', async () => {
    const { service } = messages({
      suppressionsFor: vi.fn(() =>
        Promise.resolve([
          { email: 'sam@example.test', scope: 'REMINDER' as const, reason: 'UNSUBSCRIBE' as const },
        ]),
      ),
    });

    await expect(service.resend(MESSAGE)).resolves.toEqual({ queued: true, n: 2 });
  });

  it('refuses a message whose body was purged, or that does not exist', async () => {
    const purged = messages({
      resendSource: vi.fn(() =>
        Promise.resolve({
          toEmail: 'a@b.test',
          category: 'TRANSACTIONAL' as const,
          bodyPurged: true,
          resends: 0,
        }),
      ),
    });
    const missing = messages({ resendSource: vi.fn(() => Promise.resolve(null)) });

    await expect(purged.service.resend(MESSAGE)).rejects.toBeInstanceOf(ConflictError);
    await expect(missing.service.resend(MESSAGE)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('test send', () => {
  function testSend() {
    const enqueueTestSend = vi.fn(() => Promise.resolve());
    const limit = vi.fn(() => Promise.resolve());
    const service = createTestSendService({
      ownerEmail: vi.fn(() => Promise.resolve('owner@example.test')),
      enqueueTestSend,
      limit,
    });
    return { service, enqueueTestSend, limit };
  }

  it('sends to the owner by default, rate limited', async () => {
    const { service, enqueueTestSend, limit } = testSend();

    expect(await service.send(OWNER, { template: 'booking.reminder' })).toEqual({
      queued: true,
      to: 'owner@example.test',
    });
    expect(limit).toHaveBeenCalledWith(OWNER);
    expect(enqueueTestSend).toHaveBeenCalledWith({
      template: 'booking.reminder',
      to: 'owner@example.test',
    });
  });

  it('sends to another address when one is given (the route demands a fresh sign-in)', async () => {
    const { service, enqueueTestSend } = testSend();

    await service.send(OWNER, { template: 'digest.agenda', to: 'qa@example.test' });

    expect(enqueueTestSend).toHaveBeenCalledWith({
      template: 'digest.agenda',
      to: 'qa@example.test',
    });
  });

  it('refuses keys that are not templates, and lists the ones that are', async () => {
    const { service } = testSend();

    await expect(service.send(OWNER, { template: 'raw' })).rejects.toBeInstanceOf(ValidationError);
    expect(service.templates().map((t) => t.key)).toContain('booking.confirmed.invitee');
    expect(service.templates().map((t) => t.key)).not.toContain('raw');
  });
});

describe('suppressions', () => {
  function suppressions(found: Awaited<ReturnType<SuppressionsRepository['find']>> = null) {
    const repository: SuppressionsRepository = {
      list: vi.fn(() => Promise.resolve([])),
      create: vi.fn(() =>
        Promise.resolve({
          id: 's1',
          email: 'sam@example.test',
          scope: 'ALL' as const,
          reason: 'MANUAL' as const,
          sourceMessageId: null,
          createdAt: at('2026-10-13T09:00:00.000Z'),
        }),
      ),
      find: vi.fn(() => Promise.resolve(found)),
      remove: vi.fn(() => Promise.resolve()),
      latestMessageTo: vi.fn(() => Promise.resolve(MESSAGE)),
      appendEvent: vi.fn(() => Promise.resolve()),
    };
    const logger = { info: vi.fn() };
    return { service: createSuppressionsService({ repository, logger }), repository, logger };
  }
  const row = (reason: 'HARD_BOUNCE' | 'COMPLAINT') => ({
    id: 's1',
    email: 'sam@example.test',
    scope: 'ALL' as const,
    reason,
    sourceMessageId: MESSAGE,
    createdAt: at('2026-10-10T09:00:00.000Z'),
  });

  it('adds a manual suppression of all mail', async () => {
    const { service, repository } = suppressions();

    const view = await service.add('sam@example.test');

    expect(repository.create).toHaveBeenCalledWith('sam@example.test');
    expect(view).toMatchObject({ reason: 'MANUAL', scope: 'ALL' });
  });

  it('removes a suppression and audits it on the address’s latest message', async () => {
    const { service, repository, logger } = suppressions(row('HARD_BOUNCE'));

    await service.remove(OWNER, 's1', {});

    expect(repository.remove).toHaveBeenCalledWith('s1');
    expect(repository.appendEvent).toHaveBeenCalledWith(MESSAGE, 'SUPPRESSION_REMOVED', {
      reason: 'HARD_BOUNCE',
      scope: 'ALL',
      removedBy: OWNER,
    });
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'suppression.removed', userId: OWNER }),
      expect.any(String),
    );
  });

  it('asks for an explicit yes before lifting a spam complaint', async () => {
    const { service, repository } = suppressions(row('COMPLAINT'));

    await expect(service.remove(OWNER, 's1', {})).rejects.toBeInstanceOf(ConflictError);
    expect(repository.remove).not.toHaveBeenCalled();

    await service.remove(OWNER, 's1', { confirmComplaint: true });
    expect(repository.remove).toHaveBeenCalledWith('s1');
  });

  it('404s an unknown suppression', async () => {
    const { service } = suppressions(null);

    await expect(service.remove(OWNER, 's1', {})).rejects.toBeInstanceOf(NotFoundError);
  });
});
