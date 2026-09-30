import { Router } from 'express';

import { apiSuccess } from '@scheduler/shared';

import type { PublicProfileService } from './public-profile.service';

const CACHE_SECONDS = 60;

/** Anonymous `/api/v1/public/*`. Only public-profile mappers may shape responses here. */
export function publicProfileRoutes(service: PublicProfileService): Router {
  const router = Router();
  router.get('/users/:username', async (req, res) => {
    const profile = await service.byUsername(req.params.username);
    res.setHeader('Cache-Control', `public, max-age=${String(CACHE_SECONDS)}`);
    res.json(apiSuccess(profile));
  });
  return router;
}
