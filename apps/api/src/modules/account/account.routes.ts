import { Router } from 'express';

import {
  changeEmailSchema,
  changePasswordSchema,
  confirmEmailChangeSchema,
} from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { createAccountController } from './account.controller';

/** `/api/v1/me/*` account security. Mounted behind the owner guard (auth + CSRF on writes). */
export function accountRoutes(controller: ReturnType<typeof createAccountController>): Router {
  const router = Router();
  router.get('/sessions', controller.listSessions);
  router.post('/sessions/revoke-others', controller.revokeOthers);
  router.delete('/sessions/:id', controller.revokeSession);
  router.post('/password', validate({ body: changePasswordSchema }), controller.changePassword);
  router.post('/email', validate({ body: changeEmailSchema }), controller.requestEmailChange);
  router.post(
    '/email/confirm',
    validate({ body: confirmEmailChangeSchema }),
    controller.confirmEmailChange,
  );
  return router;
}
