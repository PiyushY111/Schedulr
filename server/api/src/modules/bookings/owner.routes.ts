import { Router } from 'express';

import {
  bookingNotesSchema,
  ownerBookingsQuerySchema,
  ownerCancelSchema,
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
  router.get('/:uid', controller.detail);
  router.post('/:uid/cancel', validate({ body: ownerCancelSchema }), controller.cancel);
  router.patch('/:uid/notes', validate({ body: bookingNotesSchema }), controller.notes);
  router.post(
    '/:uid/resolve-attention',
    validate({ body: resolveAttentionSchema }),
    controller.resolveAttention,
  );
  return router;
}
