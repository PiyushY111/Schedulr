import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';

import { ipKey } from '../../lib/ip';
import { readOnly } from '../../lib/rate-limit/policies';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';

import { isWaitlistBooking, waitlistBodyToken } from './waitlist.controller';
import type { OwnerWaitlistController, PublicWaitlistController } from './waitlist.controller';

export interface PublicWaitlistLimiters {
  /** Joins per IP (each stores a row and sends an email). */
  joinIp: PolicyLimiter;
  /** Per token (hashed by the limiter) and per IP, like the approval links (Phase 12 M2). */
  token: PolicyLimiter;
  ip: PolicyLimiter;
  /** The usual booking-attempt limit per IP. */
  bookingIp: PolicyLimiter;
}

const pathToken = (req: Request) => {
  const { token } = req.params;
  return typeof token === 'string' ? token : '';
};

/** Bodies without a claim token belong to the snippet / single-use link routes after this one. */
function waitlistBookingsOnly(req: Request, _res: Response, next: NextFunction) {
  next(isWaitlistBooking(req) ? undefined : 'route');
}

/**
 * Anonymous waitlist routes (Phase 13 M6). Mounted before `/public/:username/…` (`w` and
 * `waitlist` are reserved usernames) and before the snippet and single-use link routes, which
 * take the `POST /public/bookings` bodies this router passes on. `GET`s never change anything.
 */
export function publicWaitlistRoutes(
  controller: PublicWaitlistController,
  limiters: PublicWaitlistLimiters,
): Router {
  const router = Router();
  const read = (limiter: PolicyLimiter): PolicyLimiter => ({
    ...limiter,
    policy: readOnly(limiter.policy),
  });
  const byToken = [rateLimit(limiters.token, pathToken), rateLimit(limiters.ip, ipKey)];
  const readByToken = [
    rateLimit(read(limiters.token), pathToken),
    rateLimit(read(limiters.ip), ipKey),
  ];
  router.get('/waitlist/leave/:token', ...readByToken, controller.leaveView);
  router.post('/waitlist/leave/:token', ...byToken, controller.leave);
  router.get('/w/:token', ...readByToken, controller.offer);
  // After `/waitlist/leave/:token`: `leave` would otherwise read as a username.
  router.post('/waitlist/:username/:eventSlug', rateLimit(limiters.joinIp, ipKey), controller.join);
  // The token travels in the body; the booking body is validated by the booking service.
  router.post(
    '/bookings',
    waitlistBookingsOnly,
    rateLimit(limiters.bookingIp, ipKey),
    rateLimit(limiters.token, waitlistBodyToken),
    controller.claim,
  );
  return router;
}

/** Owner `/event-types/:id/waitlist` (behind the owner guard and CSRF). */
export function ownerWaitlistRoutes(controller: OwnerWaitlistController): Router {
  const router = Router();
  router.get('/:id/waitlist', controller.list);
  router.delete('/:id/waitlist/:entryId', controller.remove);
  router.post('/:id/waitlist/:entryId/offer', controller.offerNow);
  return router;
}
