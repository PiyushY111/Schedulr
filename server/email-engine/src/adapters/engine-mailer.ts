import { CategoryMismatchError, InvalidRecipientError, TemplateDataError } from '../errors';
import { MailerError } from '../port';
import type { MailerCategory, MailerPort } from '../port';
import type { SendEmail } from '../send-email';
import type { EmailCategory } from '../types';

/** Phase 2 port categories → engine categories (suppression rules and priority). */
export const CATEGORY_FROM_PORT: Readonly<Record<MailerCategory, EmailCategory>> = {
  auth: 'ACCOUNT',
  booking: 'TRANSACTIONAL',
  system: 'TRANSACTIONAL',
  reminder: 'REMINDER',
};

const PERMANENT = [TemplateDataError, CategoryMismatchError, InvalidRecipientError];

/**
 * The Phase 2 MailerPort, backed by `sendEmail()`: pre-rendered mail is stored as the `raw`
 * template and goes through the same outbox, suppression and delivery as everything else.
 * `messageId` is the EmailMessage id. Custom `headers` are not carried over (the MIME builder
 * owns the header policy); an `.ics` attachment with a method becomes the invite part.
 */
export function createEngineMailer(sendEmail: SendEmail): MailerPort {
  return {
    async send(email) {
      const invite = email.attachments?.find((attachment) => attachment.method !== undefined);
      try {
        const result = await sendEmail({
          template: 'raw',
          to: { email: email.to },
          data: { subject: email.subject, html: email.html, text: email.text },
          category: CATEGORY_FROM_PORT[email.category],
          dedupeKey: email.dedupeKey,
          calendar:
            invite?.method === undefined
              ? undefined
              : { method: invite.method, ics: invite.content },
        });
        return { messageId: result.messageId };
      } catch (error) {
        const permanent = PERMANENT.some((type) => error instanceof type);
        throw new MailerError(
          permanent ? 'Email rejected by the engine' : 'Email engine unavailable',
          {
            permanent,
            cause: error,
          },
        );
      }
    },
  };
}
