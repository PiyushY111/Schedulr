import { Router } from 'express';
import type { RequestHandler } from 'express';

import {
  changeEmailSchema,
  changePasswordSchema,
  confirmEmailChangeSchema,
  deleteAccountSchema,
} from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { emailKey, rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { createAccountController } from './account.controller';

export interface EmailSendLimiters {
  email: PolicyLimiter;
  ip: PolicyLimiter;
}

const newEmailKey = (req: { valid: { body?: unknown } }) =>
  emailKey((req.valid.body as { newEmail: string }).newEmail);

/** `/api/v1/me/*` account security. Mounted behind the owner guard (auth + CSRF on writes). */
export function accountRoutes(
  controller: ReturnType<typeof createAccountController>,
  emailSend: EmailSendLimiters,
  /** Phase 8 M3: credential and device changes need a recent sign-in. */
  recentAuth: RequestHandler,
  /** Multi-user: `POST /me/delete-account`. */
  deleteAccount: RequestHandler,
): Router {
  const router = Router();
  router.get('/sessions', controller.listSessions);
  router.post('/sessions/revoke-others', recentAuth, controller.revokeOthers);
  router.delete('/sessions/:id', recentAuth, controller.revokeSession);
  router.post(
    '/password',
    recentAuth,
    validate({ body: changePasswordSchema }),
    controller.changePassword,
  );
  // Each request emails a link: limited per target address and per IP (Phase 8 M1).
  router.post(
    '/email',
    recentAuth,
    rateLimit(emailSend.ip, ipKey),
    validate({ body: changeEmailSchema }),
    rateLimit(emailSend.email, newEmailKey),
    controller.requestEmailChange,
  );
  router.post(
    '/email/confirm',
    validate({ body: confirmEmailChangeSchema }),
    controller.confirmEmailChange,
  );
  router.post(
    '/delete-account',
    recentAuth,
    validate({ body: deleteAccountSchema }),
    deleteAccount,
  );
  return router;
}
