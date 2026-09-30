import { Router } from 'express';

import { apiSuccess } from '@scheduler/shared';

import packageJson from '../../../package.json' with { type: 'json' };

export function metaRoutes(env: string): Router {
  const router = Router();
  router.get('/meta', (_req, res) => {
    res.json(apiSuccess({ name: 'scheduler-api', version: packageJson.version, env }));
  });
  return router;
}
