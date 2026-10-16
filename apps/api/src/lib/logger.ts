import { pino } from 'pino';
import type { Logger } from 'pino';

import type { ApiEnv } from '@scheduler/shared/env';

export type { Logger };

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  'res.headers["x-csrf-token"]',
  // Redirects to Google carry state / nonce / PKCE challenge.
  'res.headers.location',
  '*.password',
  '*.token',
  // OAuth (Phase 5): tokens, codes and PKCE verifiers never reach the logs.
  '*.accessToken',
  '*.refreshToken',
  '*.access_token',
  '*.refresh_token',
  '*.id_token',
  '*.code',
  '*.code_verifier',
  '*.codeVerifier',
  'authorization',
  '*.authorization',
  // Phase 11: capability tokens of single-use links, polls, voters' edits and snippets.
  '*.singleUseToken',
  '*.shareSnippetToken',
  '*.pollToken',
  '*.editToken',
  '*.manageToken',
];

export function createLogger(env: Pick<ApiEnv, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service: 'api' },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    ...(env.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
      : {}),
  });
}
