import { Router } from 'express';

import { globalRuleCreateSchema, globalRulePatchSchema, globalRuleSchema } from '@scheduler/shared';

import { validate } from '../../middleware/validate';

import type { GlobalRulesController } from './global-rules.controller';

/** Owner-only (mounted behind the owner guard at /global-rules). */
export function globalRulesRoutes(controller: GlobalRulesController): Router {
  const router = Router();
  router.get('/', controller.list);
  router.post('/', validate({ body: globalRuleCreateSchema }), controller.create);
  // Before /:id so `preview` is never read as an id.
  router.post('/preview', validate({ body: globalRuleSchema }), controller.preview);
  router.patch('/:id', validate({ body: globalRulePatchSchema }), controller.update);
  router.delete('/:id', controller.remove);
  return router;
}
