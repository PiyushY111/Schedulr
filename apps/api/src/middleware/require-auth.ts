import type { RequestHandler } from 'express';

import { UnauthorizedError } from '../lib/errors';

/** 401 unless middleware/session.ts attached a valid session. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  next(req.auth === undefined ? new UnauthorizedError() : undefined);
};
