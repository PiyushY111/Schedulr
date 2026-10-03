import { pino } from 'pino';
import type { Logger } from 'pino';

import type { MailerEnv } from '@scheduler/shared/env';

export type { Logger };

/**
 * Never log message bodies, raw inbound mail or key material: a reset link or a DKIM key in a
 * log line is a leak.
 */
export const REDACT_PATHS = [
  'raw',
  'htmlBody',
  'textBody',
  'privateKey',
  '*.raw',
  '*.privateKey',
  'data.raw',
];

export function createLogger(env: Pick<MailerEnv, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service: 'mailer' },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
  });
}
