import type { RequestHandler } from 'express';

import { ErrorCode } from '@scheduler/shared';

import { AppError } from '../lib/errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * CSRF defence for pages that cannot send a token (Bull Board): unsafe methods must come from an
 * allowed Origin, or Referer when Origin is absent (OWASP "verifying origin with standard headers").
 */
export function requireSameOrigin(allowedUrls: readonly string[]): RequestHandler {
  const allowed = new Set(allowedUrls.map(originOf));
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const origin = req.get('origin') ?? originOf(req.get('referer') ?? '');
    next(
      origin !== undefined && allowed.has(origin)
        ? undefined
        : new AppError(ErrorCode.CSRF_INVALID, 403, 'Cross-origin request rejected'),
    );
  };
}
