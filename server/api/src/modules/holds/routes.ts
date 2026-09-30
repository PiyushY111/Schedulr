import { Router } from 'express';

import { holdCreateSchema } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { RateLimiterRedis } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { HoldsController } from './controller';

/** Anonymous `/public/holds` (soft holds, Phase 6 M3); creation is limited per IP. */
export function holdsRoutes(controller: HoldsController, limiter: RateLimiterRedis): Router {
  const router = Router();
  router.post(
    '/holds',
    rateLimit(limiter, ipKey),
    validate({ body: holdCreateSchema }),
    controller.create,
  );
  router.delete('/holds/:holdId', controller.release);
  return router;
}
