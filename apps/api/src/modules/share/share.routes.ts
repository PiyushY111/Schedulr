import { Router } from 'express';
import type { Request, Response } from 'express';

import { apiSuccess } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';

import { qrSizeOf } from './qr.service';
import type { ShareService } from './share.service';

const DAY_SECONDS = 86_400;
const YEAR_SECONDS = 365 * DAY_SECONDS;
const META_SECONDS = 600;

const param = (req: Request, name: string) => {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
};

/** An image named by its content hash (`?v=`) never changes; without one, an hour. */
const imageCache = (req: Request, res: Response) => {
  res.setHeader(
    'Cache-Control',
    typeof req.query.v === 'string'
      ? `public, max-age=${String(YEAR_SECONDS)}, immutable`
      : 'public, max-age=3600',
  );
};

/**
 * Anonymous share assets (Phase 12 M5), mounted before the profile/event routes: a dot can never
 * be in a username or slug, so `qr.svg`, `og.png` and `meta.json` never shadow a real page.
 */
export function shareRoutes(share: ShareService, limiter: PolicyLimiter): Router {
  const router = Router();
  const limited = rateLimit(limiter, ipKey);

  for (const format of ['svg', 'png'] as const) {
    router.get(`/:username/:eventSlug/qr.${format}`, limited, async (req, res) => {
      const qr = await share.qr(
        param(req, 'username'),
        param(req, 'eventSlug'),
        format,
        qrSizeOf(req.query.size),
      );
      res.setHeader('Content-Type', qr.contentType);
      res.setHeader('Cache-Control', `public, max-age=${String(DAY_SECONDS)}`);
      res.send(qr.body);
    });
  }

  router.get('/:username/:eventSlug/og.png', limited, async (req, res) => {
    const { body } = await share.eventImage(param(req, 'username'), param(req, 'eventSlug'));
    imageCache(req, res);
    res.type('png').send(Buffer.from(body));
  });

  router.get('/:username/og.png', limited, async (req, res) => {
    const { body } = await share.profileImage(param(req, 'username'));
    imageCache(req, res);
    res.type('png').send(Buffer.from(body));
  });

  router.get('/:username/:eventSlug/meta.json', limited, async (req, res) => {
    const meta = await share.eventMeta(param(req, 'username'), param(req, 'eventSlug'));
    res.setHeader('Cache-Control', `public, max-age=${String(META_SECONDS)}`);
    res.json(apiSuccess(meta));
  });

  router.get('/:username/meta.json', limited, async (req, res) => {
    const meta = await share.profileMeta(param(req, 'username'));
    res.setHeader('Cache-Control', `public, max-age=${String(META_SECONDS)}`);
    res.json(apiSuccess(meta));
  });

  return router;
}
