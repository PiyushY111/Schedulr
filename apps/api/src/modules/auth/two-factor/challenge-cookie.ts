import type { CookieOptions, Request, Response } from 'express';

import { isSecureCookieEnv } from '../../../lib/cookies';
import type { CookieEnv } from '../../../lib/cookies';

import { CHALLENGE_TTL_SEC } from './challenge.store';

const NAME = 'tfa_challenge';
/** Only the 2FA routes ever see it; it opens nothing else (it is not a session). */
const PATH = '/api/v1/auth/2fa';

/** `__Host-` needs Path=/, so the Secure variant uses `__Secure-` (still blocks cookie tossing). */
const cookieName = (env: CookieEnv) => (isSecureCookieEnv(env) ? `__Secure-${NAME}` : NAME);

const options = (env: CookieEnv): CookieOptions => ({
  httpOnly: true,
  secure: isSecureCookieEnv(env),
  sameSite: 'lax',
  path: PATH,
});

/** F01: the pending sign-in after the first factor, 5 minutes, HttpOnly. */
export function setChallengeCookie(res: Response, env: CookieEnv, token: string): void {
  res.cookie(cookieName(env), token, { ...options(env), maxAge: CHALLENGE_TTL_SEC * 1000 });
}

export function clearChallengeCookie(res: Response, env: CookieEnv): void {
  res.clearCookie(cookieName(env), options(env));
}

export function readChallengeCookie(req: Request, env: CookieEnv): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[cookieName(env)];
  return typeof value === 'string' ? value : undefined;
}
