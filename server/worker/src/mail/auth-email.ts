import type { SendEmail, SendEmailResult } from '@scheduler/email-engine';
import type { SendAuthEmailPayload } from '@scheduler/jobs';
import { AUTH_TOKEN_TTL_MINUTES } from '@scheduler/shared';

/**
 * Phase 2 `send-auth` kinds → registry templates (Phase 7 M6). `dedupeKey` is the job id, so a
 * retried job never stores a second message.
 */
export function sendAuthEmail(
  sendEmail: SendEmail,
  { kind, to, data }: SendAuthEmailPayload,
  dedupeKey: string | undefined,
): Promise<SendEmailResult> {
  const base = { to: { email: to, name: data.name }, category: 'ACCOUNT', dedupeKey } as const;
  // Missing links/addresses are caught by the template schemas (TemplateDataError).
  const link = data.link ?? '';
  const newEmail = data.newEmail ?? '';
  switch (kind) {
    case 'verify-email':
      return sendEmail({
        ...base,
        template: 'account.verify-email',
        data: { name: data.name, link, expiresInMinutes: AUTH_TOKEN_TTL_MINUTES.EMAIL_VERIFY },
      });
    case 'reset-password':
      return sendEmail({
        ...base,
        template: 'account.reset-password',
        data: { name: data.name, link, expiresInMinutes: AUTH_TOKEN_TTL_MINUTES.PASSWORD_RESET },
      });
    case 'email-change':
      return sendEmail({
        ...base,
        template: 'account.email-change',
        data: {
          name: data.name,
          link,
          newEmail,
          expiresInMinutes: AUTH_TOKEN_TTL_MINUTES.EMAIL_CHANGE,
        },
      });
    case 'password-changed':
      return sendEmail({
        ...base,
        template: 'account.password-changed',
        data: { name: data.name },
      });
    case 'email-changed-notice':
      return sendEmail({
        ...base,
        template: 'account.email-changed-notice',
        data: { name: data.name, newEmail },
      });
  }
}
