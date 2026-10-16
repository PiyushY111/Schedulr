import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';

import { snippetCreateSchema, snippetsQuerySchema } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { readOnly } from '../../lib/rate-limit/policies';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';
import { previewQuerySchema } from '../availability/schemas';

import { isSnippetBooking, snippetBodyToken } from './controller';
import type { PublicSnippetsController, ShareSnippetsController } from './controller';

/** Owner `/share-snippets` (session + CSRF, mounted behind the owner guard). */
export function shareSnippetsRoutes(controller: ShareSnippetsController): Router {
  const router = Router();
  router.get('/', validate({ query: snippetsQuerySchema }), controller.list);
  router.post('/', validate({ body: snippetCreateSchema }), controller.create);
  // Before any `/:id` route: "slots" is never a snippet id.
  router.get('/slots', validate({ query: previewQuerySchema }), controller.freeSlots);
  router.post('/:id/revoke', controller.revoke);
  return router;
}

export interface PublicSnippetLimiters {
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

/** Bodies without a snippet token belong to the single-use link route mounted after this one. */
function snippetBookingsOnly(req: Request, _res: Response, next: NextFunction) {
  next(isSnippetBooking(req) ? undefined : 'route');
}

/**
 * Anonymous snippet routes (Phase 11 M6): the signed token is the credential. Mounted before
 * `/public/:username/…` (`q` is a reserved username) and before the single-use link routes,
 * which take the `POST /public/bookings` bodies this router passes on.
 */
export function publicSnippetRoutes(
  controller: PublicSnippetsController,
  limiters: PublicSnippetLimiters,
): Router {
  const router = Router();
  const read = (limiter: PolicyLimiter): PolicyLimiter => ({
    ...limiter,
    policy: readOnly(limiter.policy),
  });
  router.get(
    '/q/:token',
    rateLimit(read(limiters.token), pathToken),
    rateLimit(read(limiters.ip), ipKey),
    controller.page,
  );
  // The token travels in the body; the booking body is validated by the booking service.
  router.post(
    '/bookings',
    snippetBookingsOnly,
    rateLimit(limiters.bookingIp, ipKey),
    rateLimit(limiters.token, snippetBodyToken),
    controller.book,
  );
  return router;
}
