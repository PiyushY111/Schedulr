import { Router } from 'express';
import type { Request } from 'express';

import { apiSuccess } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { RateLimiterRedis } from '../../middleware/rate-limit';

import type { PublicService } from './service';

const CACHE_SECONDS = 30;
const param = (req: Request, name: string) => {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
};

/** Anonymous `/api/v1/public/:username[/:eventSlug]`, limited per client IP. */
export function publicRoutes(service: PublicService, limiter: RateLimiterRedis): Router {
  const router = Router();
  const limited = rateLimit(limiter, ipKey);

  router.get('/:username', limited, async (req, res) => {
    const page = await service.profile(param(req, 'username'));
    res.setHeader('Cache-Control', `public, max-age=${String(CACHE_SECONDS)}`);
    res.json(apiSuccess(page));
  });

  router.get('/:username/:eventSlug', limited, async (req, res) => {
    const page = await service.event(param(req, 'username'), param(req, 'eventSlug'));
    res.setHeader('Cache-Control', `public, max-age=${String(CACHE_SECONDS)}`);
    res.json(apiSuccess(page));
  });

  return router;
}
