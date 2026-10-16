import type { RequestHandler } from 'express';

import type { DeleteAccountInput } from '@scheduler/shared';

import { clearSessionCookie } from '../../lib/cookies';
import type { CookieEnv } from '../../lib/cookies';
import { UnauthorizedError } from '../../lib/errors';
import type { Csrf } from '../../middleware/csrf';

import type { AccountDeletionService } from './account-deletion.service';

/** `POST /me/delete-account`: deletes, then leaves the browser signed out (like logout). */
export function createAccountDeletionController(
  deletion: AccountDeletionService,
  { env, csrf }: { env: CookieEnv; csrf: Csrf },
): RequestHandler {
  return async (req, res) => {
    if (req.auth === undefined) throw new UnauthorizedError();
    await deletion.deleteAccount(req.auth, req.valid.body as DeleteAccountInput);
    clearSessionCookie(res, env);
    csrf.issueToken(res, undefined);
    res.status(204).end();
  };
}
