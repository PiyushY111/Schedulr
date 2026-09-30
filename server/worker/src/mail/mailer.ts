import type { MailerPort } from '@scheduler/email-engine';
import { createDevMailer } from '@scheduler/email-engine/dev';
import type { WorkerEnv } from '@scheduler/shared/env';

type MailerEnv = Pick<WorkerEnv, 'NODE_ENV' | 'MAIL_FROM' | 'SMTP_HOST' | 'SMTP_PORT'>;

/** Dev/test: plain SMTP to Mailpit. Production has no mailer until the Phase 7 engine. */
export function createMailer(env: MailerEnv): MailerPort {
  if (env.NODE_ENV === 'production') {
    throw new Error(
      'No mailer configured for production: the dev SMTP adapter is not for real mail. ' +
        'Wire the Phase 7 email engine before deploying the worker.',
    );
  }
  return createDevMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, from: env.MAIL_FROM });
}
