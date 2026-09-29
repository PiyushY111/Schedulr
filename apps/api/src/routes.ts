import { Router } from 'express';

import type { AppDeps } from './app-deps';
import type { AppServices } from './app-services';
import { requireAuth } from './middleware/require-auth';
import { requireOwner } from './middleware/require-owner';
import { authRoutes } from './modules/auth/routes';
import { metaRoutes } from './modules/meta/routes';

/**
 * Everything under /api/v1. Secure by default: only the routers mounted before the owner guard
 * (`/meta`, `/auth/*`, and `/public/*` once it exists) are reachable anonymously; every other
 * path, including unknown ones, needs the owner session and a CSRF token for unsafe methods.
 */
export function apiRoutes(deps: AppDeps, services: AppServices): Router {
  const router = Router();

  // Public
  router.use(metaRoutes(deps.env.NODE_ENV));
  router.use('/auth', services.csrf.protect, authRoutes(services.csrf));

  // Owner only. Auth runs before CSRF so anonymous callers get 401, not 403.
  router.use(requireAuth, requireOwner, services.csrf.protect);
  return router;
}
