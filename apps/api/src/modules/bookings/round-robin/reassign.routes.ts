import { Router } from 'express';

import { apiSuccess, bookingReassignSchema } from '@scheduler/shared';
import type { BookingReassign } from '@scheduler/shared';

import { authOf, idParam } from '../../../lib/request';
import { validate } from '../../../middleware/validate';
import type { OwnerBookingService } from '../owner.service';

import type { ReassignService } from './reassign.service';

const uidOf = (params: Record<string, unknown>) =>
  typeof params.uid === 'string' ? params.uid : '';

/** Phase 13 M3: `POST /bookings/:uid/reassign` (owner only). Answers with the booking's detail. */
export function reassignRoutes(reassign: ReassignService, owner: OwnerBookingService): Router {
  const router = Router();
  router.post('/:uid/reassign', validate({ body: bookingReassignSchema }), async (req, res) => {
    const { userId } = authOf(req);
    const uid = uidOf(req.params);
    await reassign.reassign(userId, uid, req.valid.body as BookingReassign);
    res.json(apiSuccess(await owner.detail(userId, uid)));
  });
  return router;
}

/**
 * Phase 13 M3 (M0 follow-up): a removed co-host's upcoming bookings, and "Reassign all" for the
 * round-robin ones. Mounted at `/team` (owner only).
 */
export function teamBookingsRoutes(reassign: ReassignService): Router {
  const router = Router();
  router.get('/members/:id/bookings', async (req, res) => {
    res.json(apiSuccess({ bookings: await reassign.upcomingOf(authOf(req).userId, idParam(req)) }));
  });
  router.post('/members/:id/reassign-bookings', async (req, res) => {
    res.json(apiSuccess(await reassign.reassignAll(authOf(req).userId, idParam(req))));
  });
  return router;
}
