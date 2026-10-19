import { Router } from 'express';
import type { Request } from 'express';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';

import { manageLimits } from './manage.routes';
import type { ManageLimiters } from './manage.routes';
import type { PublicBookingsController } from './public.controller';

export interface PublicBookingLimiters {
  /** Booking attempts per client IP. */
  createIp: PolicyLimiter;
  /** Phase 13 M5: series previews per client IP. */
  previewIp: PolicyLimiter;
  /** The `.ics` link is a capability like the manage link: same counters. */
  manage: ManageLimiters;
}

const queryToken = (req: Request) => (typeof req.query.token === 'string' ? req.query.token : '');

/**
 * Anonymous `/public/bookings/*`. The body is validated by the service: its schema is built from
 * the event's questions and durations. Bot protection (Phase 8 M2) runs inside the service, after
 * an idempotent replay is answered, so a retried request never spends its Turnstile token twice.
 */
export function publicBookingRoutes(
  controller: PublicBookingsController,
  limiters: PublicBookingLimiters,
): Router {
  const router = Router();
  router.post(
    '/bookings/:username/:eventSlug',
    rateLimit(limiters.createIp, ipKey),
    controller.create,
  );
  router.post(
    '/series/:username/:eventSlug/preview',
    rateLimit(limiters.previewIp, ipKey),
    controller.previewSeries,
  );
  router.get(
    '/bookings/:uid/ics',
    ...manageLimits(limiters.manage, queryToken, { read: true }),
    controller.download,
  );
  return router;
}
