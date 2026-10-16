import type { Logger } from 'pino';

import { renderSample } from '@scheduler/email-engine';
import type { EmailCategory, SendEmail } from '@scheduler/email-engine';
import type { ResendMessagePayload, TestSendPayload } from '@scheduler/jobs';

/** What a resend repeats: the stored message as it went out. */
export interface ResendSource {
  id: string;
  toEmail: string;
  toName: string | null;
  fromName: string | null;
  replyTo: string | null;
  subject: string;
  category: EmailCategory;
  /** Null once the retention job purged the body (then it cannot be resent). */
  htmlBody: string | null;
  textBody: string | null;
  icsMethod: string | null;
  icsBody: string | null;
  unsubscribeToken: string | null;
  bookingId: string | null;
}

export interface AdminEmailDeps {
  load: (messageId: string) => Promise<ResendSource | null>;
  sendEmail: SendEmail;
  logger: Pick<Logger, 'info' | 'warn'>;
}

const icsMethodOf = (value: string | null) =>
  value === 'REQUEST' || value === 'CANCEL' ? value : null;

/**
 * Phase 10 M6 message-log actions, run in the worker like all mail. A resend is the stored
 * email again (new Message-ID, linked by `resentFromId`, deduped per attempt number); a test send
 * renders one template with sample data as TEST mail, which stats leave out.
 */
export function createAdminEmailJobs({ load, sendEmail, logger }: AdminEmailDeps) {
  async function resend({ messageId, n }: ResendMessagePayload) {
    const original = await load(messageId);
    if (original === null) return { status: 'not-found' as const };
    if (original.htmlBody === null || original.textBody === null) {
      logger.warn({ messageId }, 'Cannot resend: the body was purged');
      return { status: 'body-purged' as const };
    }
    const method = icsMethodOf(original.icsMethod);
    const result = await sendEmail({
      template: 'raw',
      category: original.category,
      to: {
        email: original.toEmail,
        ...(original.toName === null ? {} : { name: original.toName }),
      },
      data: { subject: original.subject, html: original.htmlBody, text: original.textBody },
      ...(original.fromName === null ? {} : { fromName: original.fromName }),
      ...(original.replyTo === null ? {} : { replyTo: original.replyTo }),
      ...(original.bookingId === null ? {} : { bookingId: original.bookingId }),
      ...(method === null || original.icsBody === null
        ? {}
        : { calendar: { method, ics: original.icsBody } }),
      ...(original.category === 'REMINDER' && original.unsubscribeToken !== null
        ? { unsubscribeToken: original.unsubscribeToken }
        : {}),
      dedupeKey: `resend:${messageId}:${String(n)}`,
      resentFromId: messageId,
    });
    logger.info({ messageId, resentAs: result.messageId, n }, 'Email resent');
    return { status: 'sent' as const, messageId: result.messageId };
  }

  async function testSend({ template, to }: TestSendPayload) {
    const rendered = await renderSample(template);
    if (rendered === null) return { status: 'unknown-template' as const };
    const result = await sendEmail({
      template: 'raw',
      category: 'TEST',
      to: { email: to },
      data: { subject: `[Test] ${rendered.subject}`, html: rendered.html, text: rendered.text },
    });
    logger.info({ template, messageId: result.messageId }, 'Test email queued');
    return { status: 'sent' as const, messageId: result.messageId };
  }

  return { resend, testSend };
}
