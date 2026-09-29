import { createHmac, randomBytes } from 'node:crypto';

import type { RequestHandler, Response } from 'express';

import { apiSuccess, ErrorCode } from '@scheduler/shared';
import type { ApiEnv } from '@scheduler/shared/env';

import { AppError } from '../lib/errors';
import { safeEqual } from '../lib/tokens';

export const CSRF_COOKIE = 'csrf';
/** Production name: `__Host-` stops sibling subdomains from planting (tossing) the cookie. */
const CSRF_HOST_COOKIE = `__Host-${CSRF_COOKIE}`;

/** The cookie the SPA reads the token from (M10). */
export const csrfCookieName = (secureCookie: boolean) =>
  secureCookie ? CSRF_HOST_COOKIE : CSRF_COOKIE;
export const CSRF_HEADER = 'x-csrf-token';

const NONCE_BYTES = 32;
const ANONYMOUS = 'anon';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface CsrfOptions {
  secret: string;
  secureCookie: boolean;
}

export interface Csrf {
  /** Mints a token bound to `sessionId` (or anonymous), sets the cookie and `X-CSRF-Token` header. */
  issueToken(res: Response, sessionId: string | undefined): string;
  /** `GET /api/v1/auth/csrf` → `{ token }` for the current session. */
  route: RequestHandler;
  /** Rejects unsafe methods unless header = cookie and the signature matches the current session. */
  protect: RequestHandler;
}

/** CSRF_SECRET when set (required in production); otherwise a random per-process dev secret. */
export function resolveCsrfSecret(env: Pick<ApiEnv, 'CSRF_SECRET'>): string {
  return env.CSRF_SECRET ?? randomBytes(NONCE_BYTES).toString('base64url');
}

/**
 * Signed double-submit cookie (OWASP CSRF Prevention Cheat Sheet):
 * token = nonce "." HMAC-SHA256(secret, sessionId|anon "!" nonce), both base64url.
 */
export function createCsrf({ secret, secureCookie }: CsrfOptions): Csrf {
  const cookieName = csrfCookieName(secureCookie);
  const sign = (sessionId: string | undefined, nonce: string) =>
    createHmac('sha256', secret)
      .update(`${sessionId ?? ANONYMOUS}!${nonce}`)
      .digest('base64url');

  const isValid = (token: string, sessionId: string | undefined) => {
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [nonce = '', signature = ''] = parts;
    return nonce.length > 0 && safeEqual(signature, sign(sessionId, nonce));
  };

  const issueToken: Csrf['issueToken'] = (res, sessionId) => {
    const nonce = randomBytes(NONCE_BYTES).toString('base64url');
    const token = `${nonce}.${sign(sessionId, nonce)}`;
    // Readable by the SPA (not HttpOnly): it echoes the value back in X-CSRF-Token.
    res.cookie(cookieName, token, { path: '/', sameSite: 'lax', secure: secureCookie });
    res.setHeader(CSRF_HEADER, token);
    return token;
  };

  return {
    issueToken,
    route: (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(apiSuccess({ token: issueToken(res, req.auth?.sessionId) }));
    },
    protect: (req, _res, next) => {
      if (SAFE_METHODS.has(req.method)) {
        next();
        return;
      }
      const header = req.get(CSRF_HEADER);
      const cookies = req.cookies as Record<string, unknown> | undefined;
      const cookie = cookies?.[cookieName];
      const valid =
        header !== undefined &&
        typeof cookie === 'string' &&
        safeEqual(header, cookie) &&
        isValid(header, req.auth?.sessionId);
      next(
        valid
          ? undefined
          : new AppError(ErrorCode.CSRF_INVALID, 403, 'Invalid or missing CSRF token'),
      );
    },
  };
}
