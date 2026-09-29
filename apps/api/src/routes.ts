import { Router } from 'express';

import type { AppDeps } from './app-deps';
import type { AppServices } from './app-services';
import { mount } from './lib/route-table';
import { requireAuth } from './middleware/require-auth';
import { requireOwner } from './middleware/require-owner';
import { createAccountController } from './modules/account/account.controller';
import { accountRoutes } from './modules/account/account.routes';
import { createAuthController } from './modules/auth/auth.controller';
import { authRoutes } from './modules/auth/auth.routes';
import { createEmailVerificationController } from './modules/auth/email-verification.controller';
import { googleAuthRoutes } from './modules/auth/google/google-auth.routes';
import { createPasswordResetController } from './modules/auth/password-reset.controller';
import { metaRoutes } from './modules/meta/routes';
import { profileRoutes } from './modules/profile/profile.routes';
import { publicProfileRoutes } from './modules/public-profile/public-profile.routes';

/**
 * Everything under /api/v1. Secure by default: only the routers mounted before the owner guard
 * (`/meta`, `/auth/*`, `/public/*`) are reachable anonymously; every other
 * path, including unknown ones, needs the owner session and a CSRF token for unsafe methods.
 * Attach nested routers with `mount()` so the route audit (route-audit.test.ts) can see them.
 */
export function apiRoutes(deps: AppDeps, services: AppServices): Router {
  const router = Router();

  // Public
  mount(router, '/', metaRoutes(deps.env.NODE_ENV));
  const { csrf } = services;
  const auth = authRoutes({
    csrf,
    auth: createAuthController({ auth: services.auth, csrf, env: deps.env }),
    emailVerification: createEmailVerificationController(services.emailVerification),
    passwordReset: createPasswordResetController({
      service: services.passwordReset,
      background: services.background,
      csrf,
      env: deps.env,
    }),
    google: googleAuthRoutes({
      google: services.google,
      csrf,
      env: deps.env,
      startLimiter: services.googleStartLimiter,
    }),
    limiters: services.limiters,
  });
  mount(router, '/auth', auth, csrf.protect);

  mount(router, '/public', publicProfileRoutes(services.publicProfile));

  // Owner only: everything below, including unknown paths. Auth runs before CSRF so anonymous
  // callers get 401, not 403.
  const owner = Router();
  owner.use(requireAuth, requireOwner, csrf.protect);
  mount(owner, '/me', accountRoutes(createAccountController(services.account)));
  mount(owner, '/', profileRoutes(services.profile, services.usernameCheckLimiter));
  mount(router, '/', owner);
  return router;
}
