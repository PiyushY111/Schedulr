import { Router } from 'express';

import {
  eventSettingsSchema,
  eventTypeActiveSchema,
  eventTypeCreateSchema,
  eventTypeOrderSchema,
  eventTypeUpdateSchema,
} from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { EventSettingsController } from './event-settings.controller';
import type { EventTypesController } from './event-types.controller';

/** Owner-only (mounted behind the owner guard at /event-types). */
export function eventTypesRoutes(
  eventTypes: EventTypesController,
  settings: EventSettingsController,
): Router {
  const router = Router();
  router.get('/', eventTypes.list);
  router.post('/', validate({ body: eventTypeCreateSchema }), eventTypes.create);
  // Before `/:id` routes so "order" is never read as an id.
  router.put('/order', validate({ body: eventTypeOrderSchema }), eventTypes.reorder);
  router.get('/:id', eventTypes.get);
  router.patch('/:id', validate({ body: eventTypeUpdateSchema }), eventTypes.update);
  router.patch('/:id/active', validate({ body: eventTypeActiveSchema }), eventTypes.setActive);
  router.post('/:id/duplicate', eventTypes.duplicate);
  router.delete('/:id', eventTypes.remove);
  router.get('/:id/settings', settings.get);
  router.put('/:id/settings', validate({ body: eventSettingsSchema }), settings.replace);
  return router;
}
