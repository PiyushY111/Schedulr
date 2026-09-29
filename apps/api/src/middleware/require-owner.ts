import type { RequestHandler } from 'express';

import { ForbiddenError } from '../lib/errors';

/** 403 unless the signed-in user is the owner. Mount after requireAuth; future-proofs for co-hosts. */
export const requireOwner: RequestHandler = (req, _res, next) => {
  next(req.auth?.role === 'OWNER' ? undefined : new ForbiddenError());
};
