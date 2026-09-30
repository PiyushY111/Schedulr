import type { Request } from 'express';
import { z } from 'zod';

import type { AuthContext } from '../modules/sessions/auth-context';

import { NotFoundError, UnauthorizedError } from './errors';

export const authOf = (req: Request): AuthContext => {
  if (req.auth === undefined) throw new UnauthorizedError();
  return req.auth;
};

const uuid = z.uuid();

/** A route's `:id`; anything that is not a UUID cannot name a row, so it is a 404 (not a 400). */
export function idParam(req: Request, name = 'id'): string {
  const parsed = uuid.safeParse(req.params[name]);
  if (!parsed.success) throw new NotFoundError();
  return parsed.data;
}
