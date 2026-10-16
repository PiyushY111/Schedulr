import type { RequestHandler } from 'express';

import { ForbiddenError } from '../lib/errors';

/**
 * Multi-user (2026-10-16): 403 unless the signed-in account is the operator (the session service
 * decides: stored flag, or a verified ADMIN_EMAILS address). Mount after requireAuth.
 */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  next(req.auth?.isAdmin === true ? undefined : new ForbiddenError());
};
