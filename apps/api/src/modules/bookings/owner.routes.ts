import { Router } from 'express';

import {
  bookingNotesSchema,
  editLocationSchema,
  noShowSchema,
  ownerBookingsQuerySchema,
  ownerCancelSchema,
  requestRescheduleSchema,
  resendConfirmationSchema,
  resolveAttentionSchema,
} from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { OwnerBookingsController } from './owner.controller';

/** Owner-only `/bookings` (behind the owner guard and CSRF), addressed by the public uid. */
export function ownerBookingRoutes(controller: OwnerBookingsController): Router {
  const router = Router();
  router.get('/', validate({ query: ownerBookingsQuerySchema }), controller.list);
  // Phase 9 M9: booking someone from the owner calendar (Idempotency-Key required).
  router.post('/', controller.create);
  // Phase 10 M3: before /:uid so `export.csv` is never read as a uid. Same filters as the list.
  router.get('/export.csv', validate({ query: ownerBookingsQuerySchema }), controller.exportCsv);
  router.get('/:uid', controller.detail);
  router.post('/:uid/cancel', validate({ body: ownerCancelSchema }), controller.cancel);
  router.patch('/:uid/notes', validate({ body: bookingNotesSchema }), controller.notes);
  router.post(
    '/:uid/request-reschedule',
    validate({ body: requestRescheduleSchema }),
    controller.requestReschedule,
  );
  router.post(
    '/:uid/attendees/:attendeeId/cancel',
    validate({ body: ownerCancelSchema }),
    controller.cancelAttendee,
  );
  router.post(
    '/:uid/attendees/:attendeeId/no-show',
    validate({ body: noShowSchema }),
    controller.noShow,
  );
  router.patch('/:uid/location', validate({ body: editLocationSchema }), controller.editLocation);
  router.post(
    '/:uid/resend-confirmation',
    validate({ body: resendConfirmationSchema }),
    controller.resendConfirmation,
  );
  router.post(
    '/:uid/resolve-attention',
    validate({ body: resolveAttentionSchema }),
    controller.resolveAttention,
  );
  return router;
}
