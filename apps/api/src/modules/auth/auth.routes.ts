import { Router } from 'express';

import type { Csrf } from '../../middleware/csrf';

/** Public `/api/v1/auth/*`. Signup, login and logout join in M3. */
export function authRoutes(csrf: Csrf): Router {
  const router = Router();
  router.get('/csrf', csrf.route);
  return router;
}
