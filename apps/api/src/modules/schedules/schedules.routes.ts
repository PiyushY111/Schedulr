import { Router } from 'express';

import {
  overrideBulkSchema,
  overrideDatesSchema,
  overrideRangeQuerySchema,
  scheduleCreateSchema,
  scheduleUpdateSchema,
  weeklyRulesBodySchema,
} from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { OverridesController } from './overrides.controller';
import type { SchedulesController } from './schedules.controller';

/** Owner-only (mounted behind the owner guard at /schedules). */
export function schedulesRoutes(
  controller: SchedulesController,
  overrides: OverridesController,
): Router {
  const router = Router();
  router.get('/', controller.list);
  router.post('/', validate({ body: scheduleCreateSchema }), controller.create);
  router.get('/:id', controller.get);
  router.patch('/:id', validate({ body: scheduleUpdateSchema }), controller.update);
  router.put('/:id/rules', validate({ body: weeklyRulesBodySchema }), controller.replaceRules);
  router.post('/:id/default', controller.setDefault);
  router.delete('/:id', controller.remove);
  router.get('/:id/overrides', validate({ query: overrideRangeQuerySchema }), overrides.list);
  router.post('/:id/overrides/bulk', validate({ body: overrideBulkSchema }), overrides.bulk);
  // POST, not DELETE with a body: some proxies drop DELETE bodies.
  router.post(
    '/:id/overrides/delete',
    validate({ body: overrideDatesSchema }),
    overrides.deleteByDates,
  );
  router.delete('/:id/overrides/:overrideId', overrides.deleteOne);
  return router;
}
