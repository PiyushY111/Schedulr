import { suppressionBlocks } from '@scheduler/email-engine';
import type {
  EmailEventView,
  EmailMessageDetail,
  EmailMessageListItem,
  EmailMessagesPage,
  EmailMessagesQuery,
} from '@scheduler/shared';

import { emailEventSummary } from '../../lib/email-summary';
import { ConflictError, NotFoundError } from '../../lib/errors';

import { decodeLogCursor, pageOf } from './cursor';
import type {
  MessageDetailRow,
  MessageEventRow,
  MessageListRow,
  MessagesRepository,
} from './messages.repository';

export interface MessagesServiceDeps {
  repository: MessagesRepository;
  /** Queues the worker's `resend-message` (deduped per message and `n`). */
  enqueueResend: (payload: { messageId: string; n: number }) => Promise<unknown>;
}

const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => (date === null ? null : iso(date));

function itemOf(row: MessageListRow): EmailMessageListItem {
  return {
    id: row.id,
    to: row.toEmail,
    toName: row.toName,
    subject: row.subject,
    category: row.category,
    status: row.status,
    templateKey: row.templateKey,
    createdAt: iso(row.createdAt),
    sentAt: isoOrNull(row.sentAt),
    bookingId: row.bookingId,
    resentFromId: row.resentFromId,
    lastEvent:
      row.lastEvent === null
        ? null
        : {
            type: row.lastEvent.type,
            at: iso(row.lastEvent.createdAt),
            summary: emailEventSummary(row.lastEvent.detail),
          },
  };
}

const detailOf = (detail: unknown): Record<string, unknown> | null =>
  typeof detail === 'object' && detail !== null && !Array.isArray(detail)
    ? (detail as Record<string, unknown>)
    : null;

const eventOf = (event: MessageEventRow): EmailEventView => ({
  id: event.id,
  type: event.type,
  at: iso(event.createdAt),
  summary: emailEventSummary(event.detail),
  detail: detailOf(event.detail),
});

function detailViewOf(row: MessageDetailRow): EmailMessageDetail {
  const purged = row.bodyPurgedAt !== null;
  return {
    ...itemOf(row),
    fromEmail: row.fromEmail,
    fromName: row.fromName,
    replyTo: row.replyTo,
    messageIdHdr: row.messageIdHdr,
    attempts: row.attempts,
    mxHost: row.mxHost,
    lastResponse: row.lastResponse,
    html: purged ? null : row.htmlBody,
    text: purged ? null : row.textBody,
    bodyPurgedAt: isoOrNull(row.bodyPurgedAt),
    hasHeaders: row.hasHeaders,
    trackingEnabled: row.trackingEnabled,
    bookingUid: row.bookingUid,
    resends: row.resends.map((resend) => ({ ...resend, createdAt: iso(resend.createdAt) })),
    events: [...row.events]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .map(eventOf),
  };
}

/**
 * Phase 10 M6: every email the system stored, newest first, with its delivery timeline and the
 * headers as sent. Resend queues a copy in the worker (new Message-ID, linked to the original);
 * it is refused while the recipient is suppressed for that kind of mail.
 */
export function createMessagesService({ repository, enqueueResend }: MessagesServiceDeps) {
  return {
    async list({ cursor, limit, ...filters }: EmailMessagesQuery): Promise<EmailMessagesPage> {
      const after = cursor === undefined ? null : decodeLogCursor(cursor);
      const rows = await repository.list({ ...filters, limit: limit + 1, after });
      const page = pageOf(rows, limit);
      return { items: page.rows.map(itemOf), nextCursor: page.nextCursor };
    },

    async detail(id: string): Promise<EmailMessageDetail> {
      const row = await repository.find(id);
      if (row === null) throw new NotFoundError('Email not found');
      return detailViewOf(row);
    },

    async headers(id: string): Promise<string> {
      const headers = await repository.headers(id);
      if (headers === null) throw new NotFoundError('No headers recorded for this email');
      return headers;
    },

    async resend(id: string): Promise<{ queued: true; n: number }> {
      const source = await repository.resendSource(id);
      if (source === null) throw new NotFoundError('Email not found');
      if (source.bodyPurged) {
        throw new ConflictError('This email’s content is no longer kept, so it cannot be resent', {
          details: { reason: 'body_purged' },
        });
      }
      const blocking = (await repository.suppressionsFor(source.toEmail)).find((row) =>
        suppressionBlocks(row, source.category),
      );
      if (blocking !== undefined) {
        throw new ConflictError('The recipient is suppressed; remove the suppression first', {
          details: { reason: 'suppressed', suppression: blocking.reason },
        });
      }
      const n = source.resends + 1;
      await enqueueResend({ messageId: id, n });
      return { queued: true, n };
    },
  };
}

export type MessagesService = ReturnType<typeof createMessagesService>;
