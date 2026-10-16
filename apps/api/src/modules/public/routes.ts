import { Router } from 'express';
import type { Request } from 'express';

import { apiSuccess } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import type { BotGuard } from '../bookings/bot-guard';

import type { PublicService } from './service';

const CACHE_SECONDS = 30;
const param = (req: Request, name: string) => {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
};

/** Anonymous `/api/v1/public/:username[/:eventSlug]`, limited per client IP. */
export function publicRoutes(
  service: PublicService,
  limiter: PolicyLimiter,
  botGuard: Pick<BotGuard, 'challengeFor'>,
): Router {
  const router = Router();
  const limited = rateLimit(limiter, ipKey);

  router.get('/:username', limited, async (req, res) => {
    const page = await service.profile(param(req, 'username'));
    res.setHeader('Cache-Control', `public, max-age=${String(CACHE_SECONDS)}`);
    res.json(apiSuccess(page));
  });

  router.get('/:username/:eventSlug', limited, async (req, res) => {
    const username = param(req, 'username');
    const slug = param(req, 'eventSlug');
    const page = await service.event(username, slug);
    // The form token is a signed timestamp, not a secret: a cached copy is at most 30 s older.
    const botCheck = botGuard.challengeFor(username, slug);
    res.setHeader('Cache-Control', `public, max-age=${String(CACHE_SECONDS)}`);
    res.json(apiSuccess(botCheck === null ? page : { ...page, botCheck }));
  });

  return router;
}
