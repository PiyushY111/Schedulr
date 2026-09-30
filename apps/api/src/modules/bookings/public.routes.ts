import { Router } from 'express';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { RateLimiterRedis } from '../../middleware/rate-limit';

import type { PublicBookingsController } from './public.controller';

/**
 * Anonymous `/public/bookings/*`. The body is validated by the service: its schema is built from
 * the event's questions and durations. Phase 8 adds bot protection here (seam).
 */
export function publicBookingRoutes(
  controller: PublicBookingsController,
  limiter: RateLimiterRedis,
): Router {
  const router = Router();
  router.post('/bookings/:username/:eventSlug', rateLimit(limiter, ipKey), controller.create);
  router.get('/bookings/:uid/ics', controller.download);
  return router;
}
