import { Router } from 'express';

import { apiSuccess } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';

import type { PublicProfileService } from './public-profile.service';

const CACHE_SECONDS = 60;

/** Anonymous `/api/v1/public/*`. Only public-profile mappers may shape responses here. */
export function publicProfileRoutes(service: PublicProfileService, limiter: PolicyLimiter): Router {
  const router = Router();
  router.get('/users/:username', rateLimit(limiter, ipKey), async (req, res) => {
    const { username } = req.params;
    const profile = await service.byUsername(typeof username === 'string' ? username : '');
    res.setHeader('Cache-Control', `public, max-age=${String(CACHE_SECONDS)}`);
    res.json(apiSuccess(profile));
  });
  return router;
}
