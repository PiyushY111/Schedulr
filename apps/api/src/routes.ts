import { Router } from 'express';

import type { AppDeps } from './app-deps';
import { metaRoutes } from './modules/meta/routes';

/** Everything under /api/v1. Feature modules mount their routers here. */
export function apiRoutes(deps: AppDeps): Router {
  const router = Router();
  router.use(metaRoutes(deps.env.NODE_ENV));
  return router;
}
