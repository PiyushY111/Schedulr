import { Router } from 'express';

import { calendarBlockCreateSchema, calendarQuerySchema } from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { OwnerCalendarController } from './controller';

/** Owner-only (mounted behind the owner guard and `owner-api` limit at /calendar). Phase 9 M7. */
export function ownerCalendarRoutes(controller: OwnerCalendarController): Router {
  const router = Router();
  router.get('/', validate({ query: calendarQuerySchema }), controller.range);
  router.get('/today', controller.today);
  router.post('/blocks', validate({ body: calendarBlockCreateSchema }), controller.createBlock);
  router.delete('/blocks/:externalEventId', controller.deleteBlock);
  router.post('/quick/pause', controller.pause);
  router.delete('/quick/pause', controller.resume);
  router.post('/quick/block-tomorrow', controller.blockTomorrow);
  router.post('/quick/block-rest-of-today', controller.blockRestOfToday);
  return router;
}
