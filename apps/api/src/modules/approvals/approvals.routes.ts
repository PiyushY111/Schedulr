import { Router } from 'express';
import type { Request } from 'express';

import { bulkApprovalSchema, declineRequestSchema } from '@scheduler/shared';

import { requireSameOrigin } from '../../middleware/same-origin';
import { validate } from '../../middleware/validate';
import { manageLimits } from '../bookings/manage.routes';
import type { ManageLimiters } from '../bookings/manage.routes';

import type { ApprovalsController } from './approvals.controller';

const emptyBody = validate({ body: declineRequestSchema.pick({}) });

/** Owner-only, under `/bookings` (owner guard and CSRF): approve or decline requests. */
export function ownerApprovalRoutes(controller: ApprovalsController): Router {
  const router = Router();
  // Before `/:uid/...` routes elsewhere: `approvals` is never a uid.
  router.post('/approvals', validate({ body: bulkApprovalSchema }), controller.bulk);
  router.post('/:uid/approve', emptyBody, controller.approve);
  router.post('/:uid/decline', validate({ body: declineRequestSchema }), controller.decline);
  router.post('/:uid/attendees/:attendeeId/approve', emptyBody, controller.approve);
  router.post(
    '/:uid/attendees/:attendeeId/decline',
    validate({ body: declineRequestSchema }),
    controller.decline,
  );
  return router;
}

const pathToken = (req: Request) => (typeof req.params.token === 'string' ? req.params.token : '');

/**
 * Anonymous `/public/approvals/:token` (the owner's one-click links). GET only reads (mail
 * scanners open links); POST acts, and must come from the web app's origin (the token is the
 * credential, the Origin check stops a third-party page from submitting it). Limited per token
 * and per IP against guessing.
 */
export function publicApprovalRoutes(
  controller: ApprovalsController,
  limiters: ManageLimiters,
  webUrl: string,
): Router {
  const router = Router();
  router.get(
    '/approvals/:token',
    ...manageLimits(limiters, pathToken, { read: true }),
    controller.view,
  );
  router.post(
    '/approvals/:token',
    ...manageLimits(limiters, pathToken),
    requireSameOrigin([webUrl]),
    validate({ body: declineRequestSchema }),
    controller.act,
  );
  return router;
}
