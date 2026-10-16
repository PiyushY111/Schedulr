import express, { Router } from 'express';
import type { Request } from 'express';

import { apiSuccess, AVATAR_MAX_BYTES, AVATAR_MIME_TYPES, ErrorCode } from '@scheduler/shared';

import { AppError, NotFoundError, UnauthorizedError } from '../../lib/errors';
import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import type { UserViews } from '../auth/auth.mapper';
import type { AuthContext } from '../sessions/auth-context';

import type { AvatarService } from './avatar.service';

/** Ids are random and never reused, so a served copy never goes stale. */
const IMMUTABLE = 'public, max-age=31536000, immutable';

const authOf = (req: Request): AuthContext => {
  if (req.auth === undefined) throw new UnauthorizedError();
  return req.auth;
};

/** The image bytes as the request body; anything over the limit is a 413. */
const imageBody = express.raw({ type: [...AVATAR_MIME_TYPES], limit: AVATAR_MAX_BYTES });

/** `/api/v1/me/avatar`, behind the owner guard. */
export function avatarRoutes(
  avatars: AvatarService,
  limiter: PolicyLimiter,
  views: UserViews,
): Router {
  const router = Router();
  const perUser = rateLimit(limiter, (req) => req.auth?.userId ?? 'anonymous');

  router.put('/', perUser, imageBody, async (req, res) => {
    if (!Buffer.isBuffer(req.body)) {
      throw new AppError(ErrorCode.UNSUPPORTED_MEDIA, 415, 'Send a JPG, PNG or WebP image');
    }
    const user = await avatars.upload(authOf(req), new Uint8Array(req.body));
    res.json(apiSuccess({ me: views.me(user) }));
  });

  router.delete('/', async (req, res) => {
    res.json(apiSuccess({ me: views.me(await avatars.remove(authOf(req))) }));
  });

  return router;
}

/** Anonymous `GET /api/v1/public/avatars/:userId/:file`: the stored image, from the private bucket. */
export function publicAvatarRoutes(avatars: AvatarService, limiter: PolicyLimiter): Router {
  const router = Router();
  router.get('/avatars/:userId/:file', rateLimit(limiter, ipKey), async (req, res) => {
    const file = await avatars.read(`${String(req.params.userId)}/${String(req.params.file)}`);
    if (file === null) throw new NotFoundError();
    res.set({
      'Content-Type': file.contentType,
      'Cache-Control': IMMUTABLE,
      // Email clients and other origins may show it.
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res.send(Buffer.from(file.body));
  });
  return router;
}
