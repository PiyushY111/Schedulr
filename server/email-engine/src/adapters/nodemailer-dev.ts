import nodemailer from 'nodemailer';

import { MailerError } from '../port';
import type { EmailAttachment, MailerPort } from '../port';

export interface DevMailerOptions {
  host: string;
  port: number;
  /** `Name <address>` (MAIL_FROM). */
  from: string;
}

const SMTP_PERMANENT_MIN = 500;
const SMTP_PERMANENT_MAX = 599;
const CONNECTION_TIMEOUT_MS = 10_000;

const isPermanent = (error: unknown) => {
  const code = (error as { responseCode?: unknown }).responseCode;
  return typeof code === 'number' && code >= SMTP_PERMANENT_MIN && code <= SMTP_PERMANENT_MAX;
};

const toAttachment = ({ filename, contentType, content, method }: EmailAttachment) => ({
  filename,
  content,
  contentType: method === undefined ? contentType : `${contentType}; method=${method}`,
});

/**
 * Plain SMTP, no auth or TLS, to a local relay (Mailpit in dev: UI on :8025). Not for production:
 * the Phase 7 engine replaces it behind the same port.
 */
export function createDevMailer({ host, port, from }: DevMailerOptions): MailerPort {
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: false,
    ignoreTLS: true,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
  });

  return {
    async send(email) {
      try {
        const info = await transport.sendMail({
          from,
          to: email.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
          headers: { ...email.headers, 'X-Email-Category': email.category },
          attachments: email.attachments?.map(toAttachment) ?? [],
        });
        return { messageId: info.messageId };
      } catch (error) {
        const permanent = isPermanent(error);
        throw new MailerError(permanent ? 'Recipient rejected' : 'Mail relay unavailable', {
          permanent,
          cause: error,
        });
      }
    },
  };
}
