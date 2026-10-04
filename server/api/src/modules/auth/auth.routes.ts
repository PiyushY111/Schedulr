import { Router } from 'express';

import {
  forgotPasswordSchema,
  loginSchema,
  reauthSchema,
  resetPasswordSchema,
  signupSchema,
  verifyEmailSchema,
} from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { mount } from '../../lib/route-table';
import type { Csrf } from '../../middleware/csrf';
import { emailKey, rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { requireAuth } from '../../middleware/require-auth';
import { validate } from '../../middleware/validate';

import type { createAuthController } from './auth.controller';
import type { createEmailVerificationController } from './email-verification.controller';
import type { createPasswordResetController } from './password-reset.controller';

export interface AuthLimiters {
  signupIp: PolicyLimiter;
  loginIp: PolicyLimiter;
  verifyResendUser: PolicyLimiter;
  forgotEmail: PolicyLimiter;
  forgotIp: PolicyLimiter;
  tokenIp: PolicyLimiter;
}

export interface AuthRouteDeps {
  csrf: Csrf;
  auth: ReturnType<typeof createAuthController>;
  emailVerification: ReturnType<typeof createEmailVerificationController>;
  passwordReset: ReturnType<typeof createPasswordResetController>;
  /** `/auth/google/*` (M6). */
  google: Router;
  limiters: AuthLimiters;
}

const bodyEmailKey = (req: { valid: { body?: unknown } }) =>
  emailKey((req.valid.body as { email: string }).email);

/** Public `/api/v1/auth/*` (CSRF is applied where this router is mounted). */
export function authRoutes({
  csrf,
  auth,
  emailVerification,
  passwordReset,
  google,
  limiters,
}: AuthRouteDeps): Router {
  const router = Router();
  // Responses carry the signed-in user and fresh CSRF tokens: never store them in a cache.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/csrf', csrf.route);
  router.get('/setup-status', auth.setupStatus);
  router.post(
    '/signup',
    rateLimit(limiters.signupIp, ipKey),
    validate({ body: signupSchema }),
    auth.signup,
  );
  router.post(
    '/login',
    rateLimit(limiters.loginIp, ipKey),
    validate({ body: loginSchema }),
    auth.login,
  );
  router.post('/logout', auth.logout);
  router.get('/me', requireAuth, auth.me);
  // Phase 8 M3: shares the login IP limit (and, in the service, the per-email lockout).
  router.post(
    '/reauth',
    requireAuth,
    rateLimit(limiters.loginIp, ipKey),
    validate({ body: reauthSchema }),
    auth.reauth,
  );

  router.post(
    '/verify-email',
    rateLimit(limiters.tokenIp, ipKey),
    validate({ body: verifyEmailSchema }),
    emailVerification.verify,
  );
  router.post(
    '/verify-email/resend',
    requireAuth,
    rateLimit(limiters.verifyResendUser, (req) => req.auth?.userId ?? 'anonymous'),
    emailVerification.resend,
  );
  router.post(
    '/password/forgot',
    rateLimit(limiters.forgotIp, ipKey),
    validate({ body: forgotPasswordSchema }),
    rateLimit(limiters.forgotEmail, bodyEmailKey),
    passwordReset.forgot,
  );
  router.post(
    '/password/reset',
    rateLimit(limiters.tokenIp, ipKey),
    validate({ body: resetPasswordSchema }),
    passwordReset.reset,
  );
  mount(router, '/google', google);
  return router;
}
