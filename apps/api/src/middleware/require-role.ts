import type { RequestHandler } from 'express';

import { ForbiddenError } from '../lib/errors';
import type { AuthRole } from '../modules/sessions/auth-context';

/**
 * Phase 13: 403 unless the signed-in account has one of `roles` (`requireRole('OWNER')` keeps
 * co-hosts out of owner settings). Mount after requireAuth.
 */
export function requireRole(...roles: readonly AuthRole[]): RequestHandler {
  return (req, _res, next) => {
    const role = req.auth?.role;
    next(role !== undefined && roles.includes(role) ? undefined : new ForbiddenError());
  };
}

/**
 * `requireRole('OWNER')`, except for requests `allowCoHost` accepts (e.g. reading the bookings a
 * co-host hosts while the rest of the router stays owner-only).
 */
export function requireOwnerUnless(allowCoHost: (req: Parameters<RequestHandler>[0]) => boolean) {
  const ownerOnly = requireRole('OWNER');
  const handler: RequestHandler = (req, res, next) => {
    if (req.auth?.role === 'CO_HOST' && allowCoHost(req)) {
      next();
      return;
    }
    ownerOnly(req, res, next);
  };
  return handler;
}
