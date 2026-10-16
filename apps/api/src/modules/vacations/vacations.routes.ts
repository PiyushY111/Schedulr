import { Router } from 'express';

import { vacationCreateSchema } from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { VacationsController } from './vacations.controller';

/** Owner-only (mounted behind the owner guard at /vacations). */
export function vacationsRoutes(controller: VacationsController): Router {
  const router = Router();
  router.get('/', controller.list);
  router.post('/', validate({ body: vacationCreateSchema }), controller.create);
  router.delete('/:id', controller.remove);
  return router;
}
