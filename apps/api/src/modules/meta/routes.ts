import { Router } from 'express';

import { apiSuccess } from '@scheduler/shared';

import packageJson from '../../../package.json' with { type: 'json' };

/** `commit`: the deployed git commit (GIT_COMMIT), or null when the deploy did not set it. */
export function metaRoutes(env: string, commit: string | null = null): Router {
  const router = Router();
  router.get('/meta', (_req, res) => {
    res.json(apiSuccess({ name: 'scheduler-api', version: packageJson.version, env, commit }));
  });
  return router;
}
