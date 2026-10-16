import { Router } from 'express';
import type { Request, RequestHandler } from 'express';

import {
  apiSuccess,
  dmarcSummaryQuerySchema,
  mtaStsUpdateSchema,
  warmupUpdateSchema,
} from '@scheduler/shared';
import type { MtaStsUpdate, WarmupUpdate } from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { idParam } from '../../lib/request';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { EmailDomainsService } from './email-domains.service';

export interface EmailDomainsRoutesDeps {
  domains: EmailDomainsService;
  /** Phase 10 M9: "Re-check" at most once a minute per domain. */
  recheckLimiter: PolicyLimiter;
  rotateLimiter: PolicyLimiter;
  /** Phase 8 re-auth guard: a rotation changes the signing key material. */
  recentAuth: RequestHandler;
}

const userKey = (req: { auth?: { userId: string } }) => req.auth?.userId ?? 'anonymous';
const userDomainKey = (req: Request) =>
  `${userKey(req)}:${typeof req.params.id === 'string' ? req.params.id : ''}`;

/**
 * Owner-only `/email/domains` (Phase 10 M9/M10): records, checks, DKIM rotation, MTA-STS, DMARC
 * summary and warm-up.
 */
export function emailDomainsRoutes(deps: EmailDomainsRoutesDeps): Router {
  const { domains } = deps;

  const list: RequestHandler = async (_req, res) => {
    res.json(apiSuccess(await domains.list()));
  };
  const records: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await domains.records(idParam(req))));
  };
  const checks: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await domains.checks(idParam(req))));
  };
  const recheck: RequestHandler = async (req, res) => {
    await domains.recheck(idParam(req));
    res.status(202).json(apiSuccess({ queued: true }));
  };
  const rotate: RequestHandler = async (req, res) => {
    res.status(201).json(apiSuccess(await domains.rotate(idParam(req))));
  };
  const cancelRotation: RequestHandler = async (req, res) => {
    await domains.cancelRotation(idParam(req));
    res.status(204).end();
  };
  const setMtaSts: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await domains.setMtaSts(idParam(req), req.valid.body as MtaStsUpdate)));
  };

  const dmarc: RequestHandler = async (req, res) => {
    const { days } = req.valid.query as { days: number };
    res.json(apiSuccess(await domains.dmarc(idParam(req), days)));
  };
  const warmup: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await domains.warmup(idParam(req))));
  };
  const setWarmup: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await domains.setWarmup(idParam(req), req.valid.body as WarmupUpdate)));
  };

  const router = Router();
  router.get('/', list);
  router.get('/:id/records', records);
  router.get('/:id/checks', checks);
  router.post('/:id/checks', rateLimit(deps.recheckLimiter, userDomainKey), recheck);
  router.post('/:id/dkim/rotate', deps.recentAuth, rateLimit(deps.rotateLimiter, userKey), rotate);
  router.post('/:id/dkim/rotate/cancel', cancelRotation);
  router.post('/:id/mta-sts', validate({ body: mtaStsUpdateSchema }), setMtaSts);
  // Phase 10 M10: DMARC aggregate summary and the warm-up schedule.
  router.get('/:id/dmarc', validate({ query: dmarcSummaryQuerySchema }), dmarc);
  router.get('/:id/warmup', warmup);
  router.put('/:id/warmup', validate({ body: warmupUpdateSchema }), setWarmup);
  return router;
}

/**
 * `GET /.well-known/mta-sts.txt` on `mta-sts.<domain>` (Phase 10 M9, RFC 8461 §3.2): outside
 * /api/v1, anonymous, rate limited per IP. Other hosts and domains without a policy get a 404.
 */
export function mtaStsPolicyRoutes(domains: EmailDomainsService, limiter: PolicyLimiter): Router {
  const policy: RequestHandler = async (req, res) => {
    const text = await domains.policyFor(req.hostname);
    res.setHeader('X-Robots-Tag', 'noindex');
    if (text === null) {
      res.status(404).type('text/plain').send('No MTA-STS policy here\n');
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).type('text/plain; charset=utf-8').send(text);
  };
  const router = Router();
  router.get('/.well-known/mta-sts.txt', rateLimit(limiter, ipKey), policy);
  return router;
}
