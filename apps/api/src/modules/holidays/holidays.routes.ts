import { Router } from 'express';

import { holidayImportSchema, holidayQuerySchema } from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { HolidaysController } from './holidays.controller';

/** Owner-only (mounted behind the owner guard at /holidays). */
export function holidaysRoutes(controller: HolidaysController): Router {
  const router = Router();
  router.get('/countries', controller.countries);
  router.get('/country', controller.country);
  router.get('/preview', validate({ query: holidayQuerySchema }), controller.preview);
  router.post('/import', validate({ body: holidayImportSchema }), controller.importHolidays);
  router.delete('/', validate({ query: holidayQuerySchema }), controller.remove);
  return router;
}
