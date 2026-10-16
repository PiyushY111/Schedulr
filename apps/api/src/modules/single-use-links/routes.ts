import { Router } from 'express';
import type { Request } from 'express';

import { linkCreateSchema, linksQuerySchema, oneOffCreateSchema } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { readOnly } from '../../lib/rate-limit/policies';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';
import { slotsQuerySchema } from '../availability/schemas';

import { bodyToken } from './controller';
import type { LinksController, PublicLinksController } from './controller';

/** Owner `/links` (session + CSRF, mounted behind the owner guard). */
export function linksRoutes(controller: LinksController): Router {
  const router = Router();
  router.get('/', validate({ query: linksQuerySchema }), controller.list);
  router.post('/', validate({ body: linkCreateSchema }), controller.create);
  router.get('/:id/url', controller.url);
  router.post('/:id/revoke', controller.revoke);
  router.post('/:id/duplicate', controller.duplicate);
  return router;
}

/** Owner `/one-off-meetings` (Phase 11 M3): a single-use link with its own event and windows. */
export function oneOffRoutes(controller: LinksController): Router {
  const router = Router();
  router.post('/', validate({ body: oneOffCreateSchema }), controller.createOneOff);
  return router;
}

export interface PublicLinkLimiters {
  /** Per token (the limiter hashes it): one leaked link cannot be hammered from many IPs. */
  token: PolicyLimiter;
  /** Per IP: one client cannot walk through many tokens. */
  ip: PolicyLimiter;
  /** The usual booking-attempt limit per IP. */
  bookingIp: PolicyLimiter;
}

const pathToken = (req: Request) => {
  const { token } = req.params;
  return typeof token === 'string' ? token : '';
};

/**
 * Anonymous single-use link routes (Phase 11 M2): the token is the credential. Mounted before
 * `/public/:username/…` (`links` is a reserved username too).
 */
export function publicLinkRoutes(
  controller: PublicLinksController,
  limiters: PublicLinkLimiters,
): Router {
  const router = Router();
  const read = (limiter: PolicyLimiter): PolicyLimiter => ({
    ...limiter,
    policy: readOnly(limiter.policy),
  });
  const readLimits = [
    rateLimit(read(limiters.token), pathToken),
    rateLimit(read(limiters.ip), ipKey),
  ];
  router.get('/links/:token', ...readLimits, controller.page);
  router.get(
    '/links/:token/slots',
    ...readLimits,
    validate({ query: slotsQuerySchema }),
    controller.slots,
  );
  // The token travels in the body (never in a URL or its logs); the booking body is validated
  // by the booking service, like the public booking route.
  router.post(
    '/bookings',
    rateLimit(limiters.bookingIp, ipKey),
    rateLimit(limiters.token, bodyToken),
    controller.book,
  );
  return router;
}
