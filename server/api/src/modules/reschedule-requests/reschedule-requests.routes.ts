import { Router } from 'express';
import type { Request, RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';

import { manageLimits } from '../bookings/manage.routes';
import type { ManageLimiters } from '../bookings/manage.routes';

import type { RescheduleRequestService } from './reschedule-requests.service';

const pathToken = (req: Request) => (typeof req.params.token === 'string' ? req.params.token : '');

/** Anonymous `GET /public/reschedule-requests/:token` (Phase 10 M3 D2), like the manage link. */
export function rescheduleRequestRoutes(
  requests: RescheduleRequestService,
  limiters: ManageLimiters,
): Router {
  const view: RequestHandler = async (req, res) => {
    const result = await requests.view(pathToken(req));
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.json(apiSuccess(result));
  };
  const router = Router();
  router.get(
    '/reschedule-requests/:token',
    ...manageLimits(limiters, pathToken, { read: true }),
    view,
  );
  return router;
}
