import { Router } from 'express';
import type { Request } from 'express';

import {
  apiSuccess,
  preferencesUpdateSchema,
  profileUpdateSchema,
  usernameAvailabilityQuerySchema,
} from '@scheduler/shared';
import type { PreferencesUpdate, ProfileUpdate } from '@scheduler/shared';

import { UnauthorizedError } from '../../lib/errors';
import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { RateLimiterRedis } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';
import type { UserViews } from '../auth/auth.mapper';
import type { AuthContext } from '../sessions/auth-context';

import type { ProfileService } from './profile.service';

const authOf = (req: Request): AuthContext => {
  if (req.auth === undefined) throw new UnauthorizedError();
  return req.auth;
};

/** Owner-only profile routes (mounted behind the owner guard, at the API root). */
export function profileRoutes(
  profile: ProfileService,
  usernameCheckLimiter: RateLimiterRedis,
  views: UserViews,
): Router {
  const router = Router();

  router.patch('/me/profile', validate({ body: profileUpdateSchema }), async (req, res) => {
    const user = await profile.updateProfile(authOf(req), req.valid.body as ProfileUpdate);
    res.json(apiSuccess({ me: views.me(user) }));
  });

  router.patch('/me/preferences', validate({ body: preferencesUpdateSchema }), async (req, res) => {
    const user = await profile.updatePreferences(authOf(req), req.valid.body as PreferencesUpdate);
    res.json(apiSuccess({ me: views.me(user) }));
  });

  router.get(
    '/users/username-availability',
    rateLimit(usernameCheckLimiter, ipKey),
    validate({ query: usernameAvailabilityQuerySchema }),
    async (req, res) => {
      const { username } = req.valid.query as { username: string };
      res.json(apiSuccess(await profile.usernameAvailability(authOf(req), username)));
    },
  );

  return router;
}
