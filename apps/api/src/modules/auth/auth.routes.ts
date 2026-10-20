import { Router } from 'express';
import type { RequestHandler } from 'express';

import {
  apiSuccess,
  forgotPasswordSchema,
  inviteAcceptSchema,
  loginSchema,
  reauthSchema,
  resetPasswordSchema,
  signupSchema,
  verifyEmailSchema,
} from '@scheduler/shared';

import { clientIp, ipKey } from '../../lib/ip';
import { mount } from '../../lib/route-table';
import type { Csrf } from '../../middleware/csrf';
import { emailKey, rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { requireAuth } from '../../middleware/require-auth';
import { validate } from '../../middleware/validate';
import type { BotGuard } from '../bookings/bot-guard';
import { SIGNUP_BOT_SCOPE } from '../bookings/bot-guard';

import type { AcceptInviteController } from './accept-invite.controller';
import type { createAuthController } from './auth.controller';
import type { createEmailVerificationController } from './email-verification.controller';
import type { createPasswordResetController } from './password-reset.controller';

export interface AuthLimiters {
  signupIp: PolicyLimiter;
  signupChallengeIp: PolicyLimiter;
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
  /** F01: `/auth/2fa/*`. */
  twoFactor: Router;
  /** Phase 13 M0: `/auth/invites/:token` (co-host invite page data and acceptance). */
  invites: AcceptInviteController;
  limiters: AuthLimiters;
  /** Multi-user: honeypot, timing and Turnstile on open sign-up (Phase 8 M2 guard). */
  botGuard: BotGuard;
}

const bodyEmailKey = (req: { valid: { body?: unknown } }) =>
  emailKey((req.valid.body as { email: string }).email);

/** Takes `bot` off the body (the strict sign-up schema must not see it) and checks it. */
function signupBotCheck(botGuard: BotGuard): RequestHandler {
  return async (req, _res, next) => {
    const body: unknown = req.body;
    const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
    const { bot, ...rest } = isObject ? (body as Record<string, unknown>) : {};
    if (isObject) req.body = rest;
    await botGuard.check({ bot, ...SIGNUP_BOT_SCOPE, ip: clientIp(req) });
    next();
  };
}

/** Public `/api/v1/auth/*` (CSRF is applied where this router is mounted). */
export function authRoutes({
  csrf,
  auth,
  emailVerification,
  passwordReset,
  google,
  twoFactor,
  invites,
  limiters,
  botGuard,
}: AuthRouteDeps): Router {
  const router = Router();
  // Responses carry the signed-in user and fresh CSRF tokens: never store them in a cache.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/csrf', csrf.route);
  router.get('/setup-status', auth.setupStatus);
  router.get('/signup/challenge', rateLimit(limiters.signupChallengeIp, ipKey), (_req, res) => {
    const { username, slug } = SIGNUP_BOT_SCOPE;
    res.json(apiSuccess({ botCheck: botGuard.challengeFor(username, slug) }));
  });
  router.post(
    '/signup',
    rateLimit(limiters.signupIp, ipKey),
    signupBotCheck(botGuard),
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
  // Phase 13 M0: the token is the credential, so both share the per-IP token-use limit. Accepting
  // starts a session, so it is a CSRF-protected POST like login and signup.
  router.get('/invites/:token', rateLimit(limiters.tokenIp, ipKey), invites.preview);
  router.post(
    '/invites/:token/accept',
    rateLimit(limiters.tokenIp, ipKey),
    rateLimit(limiters.signupIp, ipKey),
    validate({ body: inviteAcceptSchema }),
    invites.accept,
  );
  mount(router, '/google', google);
  mount(router, '/2fa', twoFactor);
  return router;
}
