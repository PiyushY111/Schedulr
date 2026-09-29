import { Router } from 'express';

import {
  scheduleCreateSchema,
  scheduleUpdateSchema,
  weeklyRulesBodySchema,
} from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { SchedulesController } from './schedules.controller';

/** Owner-only (mounted behind the owner guard at /schedules). */
export function schedulesRoutes(controller: SchedulesController): Router {
  const router = Router();
  router.get('/', controller.list);
  router.post('/', validate({ body: scheduleCreateSchema }), controller.create);
  router.get('/:id', controller.get);
  router.patch('/:id', validate({ body: scheduleUpdateSchema }), controller.update);
  router.put('/:id/rules', validate({ body: weeklyRulesBodySchema }), controller.replaceRules);
  router.post('/:id/default', controller.setDefault);
  router.delete('/:id', controller.remove);
  return router;
}
