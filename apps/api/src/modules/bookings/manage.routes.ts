import { Router } from 'express';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { RateLimiterRedis } from '../../middleware/rate-limit';

import type { ManageController } from './manage.controller';

/** Anonymous `/public/manage/:token` (the invitee's secret link). Changes share the booking limit. */
export function manageRoutes(controller: ManageController, limiter: RateLimiterRedis): Router {
  const router = Router();
  router.get('/manage/:token', controller.view);
  router.post('/manage/:token/reschedule', rateLimit(limiter, ipKey), controller.reschedule);
  router.post('/manage/:token/cancel', rateLimit(limiter, ipKey), controller.cancel);
  return router;
}
