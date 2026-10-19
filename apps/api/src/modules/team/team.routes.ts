import { Router } from 'express';

import { teamInviteCreateSchema } from '@scheduler/shared';

import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { TeamController } from './team.controller';

const userKey = (req: { auth?: { userId: string } }) => req.auth?.userId ?? 'anonymous';

/** Phase 13 M0, owner only (mounted at /team behind requireOwner). Invites send email: limited. */
export function teamRoutes(controller: TeamController, inviteLimiter: PolicyLimiter): Router {
  const router = Router();
  const limitInvites = rateLimit(inviteLimiter, userKey);
  router.get('/', controller.overview);
  router.post(
    '/invites',
    limitInvites,
    validate({ body: teamInviteCreateSchema }),
    controller.invite,
  );
  router.post('/invites/:id/resend', limitInvites, controller.resend);
  router.delete('/invites/:id', controller.revoke);
  router.delete('/members/:id', controller.removeMember);
  return router;
}
