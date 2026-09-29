import { pino } from 'pino';
import type { Logger } from 'pino';

import type { WorkerEnv } from '@scheduler/shared/env';

export type { Logger };

/** Auth email payloads carry live token links (`data.link`); they must never reach the logs. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  '*.password',
  '*.token',
  '*.secret',
  'link',
  '*.link',
  '*.data.link',
];

export function createLogger(env: Pick<WorkerEnv, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service: 'worker' },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    ...(env.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
      : {}),
  });
}
