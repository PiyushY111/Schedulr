import { Router } from 'express';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { RateLimiterRedis } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { AvailabilityController } from './controller';
import { previewQuerySchema, slotsQuerySchema } from './schemas';

/** Anonymous `/public/:username/:eventSlug/slots`, limited per client IP. */
export function publicSlotsRoutes(
  controller: AvailabilityController,
  limiter: RateLimiterRedis,
): Router {
  const router = Router();
  router.get(
    '/:username/:eventSlug/slots',
    rateLimit(limiter, ipKey),
    validate({ query: slotsQuerySchema }),
    controller.publicSlots,
  );
  return router;
}

/** Owner-only `/availability/preview`: same engine, no cache, inactive events too. */
export function availabilityRoutes(controller: AvailabilityController): Router {
  const router = Router();
  router.get('/preview', validate({ query: previewQuerySchema }), controller.preview);
  return router;
}
