import { Router } from 'express';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { RateLimiterRedis } from '../../middleware/rate-limit';

import type { UnsubscribeController } from './unsubscribe.controller';

/**
 * Anonymous `/email/unsubscribe/:token`. Mounted before the owner guard, so there is no session
 * and no CSRF check: mail providers POST without our cookie (RFC 8058). Rate limited per IP.
 */
export function unsubscribeRoutes(
  controller: UnsubscribeController,
  limiter: RateLimiterRedis,
): Router {
  const router = Router();
  router.get('/unsubscribe/:token', rateLimit(limiter, ipKey), controller.view);
  router.post('/unsubscribe/:token', rateLimit(limiter, ipKey), controller.unsubscribe);
  return router;
}
