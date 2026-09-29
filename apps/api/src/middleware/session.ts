import type { RequestHandler } from 'express';

import type { ApiEnv } from '@scheduler/shared/env';

import { clearSessionCookie } from '../lib/cookies';
import type { SessionService } from '../modules/sessions/session.service';

/**
 * Resolves the session cookie into `req.auth`. Never rejects a request itself (anonymous is
 * fine here; requireAuth decides). A stale or forged cookie is cleared. Infra errors → 500.
 */
export function sessionMiddleware(
  sessions: Pick<SessionService, 'resolveSession'>,
  env: Pick<ApiEnv, 'NODE_ENV' | 'SESSION_COOKIE_NAME'>,
): RequestHandler {
  return async (req, res, next) => {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const token = cookies?.[env.SESSION_COOKIE_NAME];
    if (typeof token !== 'string') {
      next();
      return;
    }

    const auth = await sessions.resolveSession(token);
    if (auth === undefined) {
      clearSessionCookie(res, env);
    } else {
      req.auth = auth;
      req.log = req.log.child({ userId: auth.userId });
    }
    next();
  };
}
