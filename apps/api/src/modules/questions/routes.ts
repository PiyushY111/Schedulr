import { Router } from 'express';

import { questionsBodySchema } from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { QuestionsController } from './controller';

/** Owner-only, mounted behind the owner guard at /event-types (next to the event type routes). */
export function questionsRoutes(controller: QuestionsController): Router {
  const router = Router();
  router.get('/:id/questions', controller.list);
  router.put('/:id/questions', validate({ body: questionsBodySchema }), controller.replace);
  return router;
}
