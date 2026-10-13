import { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';

import { ipKey } from '../../lib/ip';
import type { Logger } from '../../lib/logger';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';

import type { TrackingService } from './tracking.service';

/** 1×1 transparent GIF. */
export const PIXEL_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
);

const NOT_FOUND_PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">' +
  '<title>Link not available</title></head><body><h1>This link is not available</h1>' +
  '<p>It may have expired. Open the original email again, or contact the sender.</p></body></html>';

const pathToken = (req: Request) => (typeof req.params.token === 'string' ? req.params.token : '');
const userAgentOf = (req: Request) => req.get('user-agent');

/** Tokens are in the path: no Referer, never cached (each open must reach us), never indexed. */
const privately = (res: Response) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex');
};

/**
 * Anonymous `/email/t/o/:token.gif` and `/email/t/c/:token` (Phase 10 M8), rate limited per IP.
 * The pixel answers 200 with the GIF whatever happens, so it says nothing about the token.
 */
export function trackingRoutes(
  tracking: TrackingService,
  limiter: PolicyLimiter,
  logger: Pick<Logger, 'error'>,
): Router {
  const open: RequestHandler = async (req, res) => {
    try {
      await tracking.open(pathToken(req), userAgentOf(req));
    } catch (error) {
      logger.error({ err: error, event: 'email.tracking.open_failed' }, 'Could not record an open');
    }
    privately(res);
    res.status(200).type('image/gif').send(PIXEL_GIF);
  };

  const click: RequestHandler = async (req, res) => {
    const url = await tracking.click(pathToken(req), userAgentOf(req));
    privately(res);
    if (url === null) {
      res.status(404).type('html').send(NOT_FOUND_PAGE);
      return;
    }
    // Only ever the URL stored with the message, never anything from the request.
    res.redirect(302, url);
  };

  const router = Router();
  router.get('/t/o/:token.gif', rateLimit(limiter, ipKey), open);
  router.get('/t/c/:token', rateLimit(limiter, ipKey), click);
  return router;
}
