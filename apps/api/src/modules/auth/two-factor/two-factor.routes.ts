import { Router } from 'express';

import { twoFactorCodeInputSchema, twoFactorVerifySchema } from '@scheduler/shared';

import type { Clock } from '../../../lib/clock';
import { ipKey } from '../../../lib/ip';
import { rateLimit } from '../../../middleware/rate-limit';
import type { PolicyLimiter } from '../../../middleware/rate-limit';
import { requireAuth } from '../../../middleware/require-auth';
import { requireRecentAuth } from '../../../middleware/require-recent-auth';
import { validate } from '../../../middleware/validate';

import type { TwoFactorController } from './two-factor.controller';

export interface TwoFactorRouteDeps {
  controller: TwoFactorController;
  clock: Clock;
  /** Codes are guesses: their own per-IP limit (the login budget stays for passwords). */
  codeLimiter: PolicyLimiter;
}

/**
 * F01 `/api/v1/auth/2fa/*` (CSRF and no-store come from the auth router). Turning 2FA on needs a
 * recent sign-in; once it is on, `requireRecentAuth` asks for a fresh code instead (step-up),
 * so regenerating codes and turning it off cannot be done with a stolen session.
 */
export function twoFactorRoutes({ controller, clock, codeLimiter }: TwoFactorRouteDeps): Router {
  const router = Router();
  const recent = requireRecentAuth({ clock });
  const limited = rateLimit(codeLimiter, ipKey);

  router.get('/', requireAuth, controller.status);
  router.post('/setup', requireAuth, recent, controller.setup);
  router.post(
    '/enable',
    requireAuth,
    recent,
    limited,
    validate({ body: twoFactorCodeInputSchema }),
    controller.enable,
  );
  // Anonymous: the challenge cookie is the credential (5 minutes, 5 tries).
  router.post('/verify', limited, validate({ body: twoFactorVerifySchema }), controller.verify);
  router.post(
    '/step-up',
    requireAuth,
    limited,
    validate({ body: twoFactorCodeInputSchema }),
    controller.stepUp,
  );
  router.post('/recovery-codes', requireAuth, recent, controller.regenerate);
  router.delete('/', requireAuth, recent, controller.disable);
  return router;
}
