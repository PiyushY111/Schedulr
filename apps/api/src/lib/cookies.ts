import type { CookieOptions, Response } from 'express';

import type { ApiEnv } from '@scheduler/shared/env';

const DAY_MS = 86_400_000;
const HOST_PREFIX = '__Host-';

export type CookieEnv = Pick<ApiEnv, 'NODE_ENV' | 'SESSION_COOKIE_NAME'>;
type SessionCookieEnv = CookieEnv & Pick<ApiEnv, 'SESSION_ABSOLUTE_DAYS'>;

/** Secure in production, and always for `__Host-` names (browsers reject them otherwise). */
export const isSecureCookieEnv = (env: CookieEnv) =>
  env.NODE_ENV === 'production' || env.SESSION_COOKIE_NAME.startsWith(HOST_PREFIX);

/** HttpOnly, SameSite=Lax, Path=/, no Domain (host-only, required by `__Host-`). */
const baseOptions = (env: CookieEnv): CookieOptions => ({
  httpOnly: true,
  secure: isSecureCookieEnv(env),
  sameSite: 'lax',
  path: '/',
});

export function setSessionCookie(res: Response, env: SessionCookieEnv, token: string): void {
  res.cookie(env.SESSION_COOKIE_NAME, token, {
    ...baseOptions(env),
    maxAge: env.SESSION_ABSOLUTE_DAYS * DAY_MS,
  });
}

export function clearSessionCookie(res: Response, env: CookieEnv): void {
  res.clearCookie(env.SESSION_COOKIE_NAME, baseOptions(env));
}
