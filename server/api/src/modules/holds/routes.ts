import { Router } from 'express';

import { holdCreateSchema } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { HoldsController } from './controller';

/** Anonymous `/public/holds` (soft holds, Phase 6 M3); limited per IP. */
export function holdsRoutes(controller: HoldsController, limiter: PolicyLimiter): Router {
  const router = Router();
  router.post(
    '/holds',
    rateLimit(limiter, ipKey),
    validate({ body: holdCreateSchema }),
    controller.create,
  );
  router.delete('/holds/:holdId', rateLimit(limiter, ipKey), controller.release);
  return router;
}
