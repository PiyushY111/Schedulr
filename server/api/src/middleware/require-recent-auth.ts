import type { RequestHandler } from 'express';

import { ErrorCode } from '@scheduler/shared';

import type { Clock } from '../lib/clock';
import { AppError, UnauthorizedError } from '../lib/errors';

/** How long a sign-in or re-auth counts as "just now" for sensitive changes (Phase 8 M3). */
export const REAUTH_MAX_AGE_MS = 10 * 60_000;

const RECENT_AUTH = Symbol('recentAuth');

/** For the route audit: does this handler demand a recent sign-in? */
export const isRecentAuthRequired = (handler: unknown): boolean =>
  typeof handler === 'function' && RECENT_AUTH in handler;

/**
 * 403 `REAUTH_REQUIRED` when the session's last proof of identity is older than `maxAgeMs`.
 * Put it before validation and anything that writes: the web client retries the exact request
 * after re-auth, which is only safe because nothing happened the first time.
 */
export function requireRecentAuth({
  clock,
  maxAgeMs = REAUTH_MAX_AGE_MS,
}: {
  clock: Clock;
  maxAgeMs?: number;
}): RequestHandler {
  const handler: RequestHandler = (req, _res, next) => {
    if (req.auth === undefined) {
      next(new UnauthorizedError());
      return;
    }
    if (clock.now() - req.auth.authenticatedAt <= maxAgeMs) {
      next();
      return;
    }
    next(
      new AppError(ErrorCode.REAUTH_REQUIRED, 403, 'Confirm it is you to make this change', {
        details: { maxAgeSeconds: Math.round(maxAgeMs / 1000) },
      }),
    );
  };
  return Object.assign(handler, { [RECENT_AUTH]: true });
}
