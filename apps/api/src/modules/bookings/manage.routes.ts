import { Router } from 'express';
import type { Request, RequestHandler } from 'express';

import { seriesCancelSchema } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { readOnly } from '../../lib/rate-limit/policies';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';
import { slotsQuerySchema } from '../availability/schemas';

import type { ManageController } from './manage.controller';

export interface ManageLimiters {
  /** Per token (the limiter hashes it): one leaked link cannot be hammered from many IPs. */
  token: PolicyLimiter;
  /** Per IP: one client cannot walk through many tokens. */
  ip: PolicyLimiter;
}

const pathToken = (req: Request) => {
  const { token } = req.params;
  return typeof token === 'string' ? token : '';
};

/** Both manage counters; GETs keep the counters but fail open when Redis is down (D5). */
export function manageLimits(
  limiters: ManageLimiters,
  tokenOf: (req: Request) => string,
  { read = false } = {},
): RequestHandler[] {
  const bind = (limiter: PolicyLimiter): PolicyLimiter =>
    read ? { ...limiter, policy: readOnly(limiter.policy) } : limiter;
  return [rateLimit(bind(limiters.token), tokenOf), rateLimit(bind(limiters.ip), ipKey)];
}

/** Anonymous `/public/manage/:token` (the invitee's secret link), limited per token and per IP. */
export function manageRoutes(controller: ManageController, limiters: ManageLimiters): Router {
  const router = Router();
  router.get(
    '/manage/:token',
    ...manageLimits(limiters, pathToken, { read: true }),
    controller.view,
  );
  router.get(
    '/manage/:token/slots',
    ...manageLimits(limiters, pathToken, { read: true }),
    validate({ query: slotsQuerySchema }),
    controller.slots,
  );
  router.post(
    '/manage/:token/reschedule',
    ...manageLimits(limiters, pathToken),
    controller.reschedule,
  );
  router.post('/manage/:token/cancel', ...manageLimits(limiters, pathToken), controller.cancel);
  router.post(
    '/manage/:token/series/cancel',
    ...manageLimits(limiters, pathToken),
    validate({ body: seriesCancelSchema }),
    controller.cancelSeries,
  );
  return router;
}
