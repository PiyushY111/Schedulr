import type { Request, Response } from 'express';

import { apiSuccess, TWO_FACTOR_NEXT } from '@scheduler/shared';
import type { ApiEnv } from '@scheduler/shared/env';

import { setSessionCookie } from '../../lib/cookies';
import { clientIp } from '../../lib/ip';
import type { Csrf } from '../../middleware/csrf';

import type { UserViews } from './auth.mapper';
import { isPendingTwoFactor } from './auth.service';
import type { AuthRequestContext, SignedIn, SignInResult } from './auth.service';
import { setChallengeCookie } from './two-factor/challenge-cookie';

export type AuthCookieEnv = Pick<
  ApiEnv,
  'NODE_ENV' | 'SESSION_COOKIE_NAME' | 'SESSION_ABSOLUTE_DAYS'
>;

/** The session cookie the browser already had (to revoke on rotation) plus client metadata. */
export function authRequestContext(req: Request, env: AuthCookieEnv): AuthRequestContext {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const previous = cookies?.[env.SESSION_COOKIE_NAME];
  return {
    previousToken: typeof previous === 'string' ? previous : undefined,
    meta: { userAgent: req.get('user-agent'), ip: clientIp(req) },
  };
}

/** New session → new cookie, a CSRF token bound to it (X-CSRF-Token header), and `{ me }`. */
export function respondSignedIn(
  res: Response,
  { env, csrf, views }: { env: AuthCookieEnv; csrf: Csrf; views: UserViews },
  status: number,
  { user, session }: SignedIn,
): void {
  setSessionCookie(res, env, session.token);
  csrf.issueToken(res, session.auth.sessionId);
  res.status(status).json(apiSuccess({ me: views.me(user) }));
}

/**
 * F01: a session as above, or, when the account has 2FA, the challenge cookie and
 * `{ next: "two-factor" }` (no session, no user details until the code is right).
 */
export function respondSignInResult(
  res: Response,
  deps: { env: AuthCookieEnv; csrf: Csrf; views: UserViews },
  status: number,
  result: SignInResult,
): void {
  if (!isPendingTwoFactor(result)) {
    respondSignedIn(res, deps, status, result);
    return;
  }
  setChallengeCookie(res, deps.env, result.challengeToken);
  deps.csrf.issueToken(res, undefined);
  res.status(200).json(apiSuccess({ next: TWO_FACTOR_NEXT }));
}
