import { Router } from 'express';
import type { Request } from 'express';

import { apiSuccess, avatarCompleteSchema } from '@scheduler/shared';
import type { AvatarComplete } from '@scheduler/shared';

import { UnauthorizedError } from '../../lib/errors';
import { rateLimit } from '../../middleware/rate-limit';
import type { RateLimiterRedis } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';
import type { UserViews } from '../auth/auth.mapper';
import type { AuthContext } from '../sessions/auth-context';

import type { AvatarService } from './avatar.service';

const authOf = (req: Request): AuthContext => {
  if (req.auth === undefined) throw new UnauthorizedError();
  return req.auth;
};

/** `/api/v1/me/avatar/*`, behind the owner guard. */
export function avatarRoutes(
  avatars: AvatarService,
  limiter: RateLimiterRedis,
  views: UserViews,
): Router {
  const router = Router();
  const perUser = rateLimit(limiter, (req) => req.auth?.userId ?? 'anonymous');

  router.post('/signature', perUser, (req, res) => {
    res.json(apiSuccess(avatars.createUploadSignature(authOf(req))));
  });

  router.post('/complete', perUser, validate({ body: avatarCompleteSchema }), async (req, res) => {
    const user = await avatars.complete(authOf(req), req.valid.body as AvatarComplete);
    res.json(apiSuccess({ me: views.me(user) }));
  });

  router.delete('/', async (req, res) => {
    res.json(apiSuccess({ me: views.me(await avatars.remove(authOf(req))) }));
  });

  return router;
}
