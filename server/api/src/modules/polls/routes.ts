import { Router } from 'express';
import type { Request } from 'express';

import {
  pollCreateSchema,
  pollFinalizeSchema,
  pollsQuerySchema,
  pollUpdateSchema,
  voteUpdateSchema,
} from '@scheduler/shared';

import { ipKey } from '../../lib/ip';
import { readOnly } from '../../lib/rate-limit/policies';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';
import { slotsQuerySchema } from '../availability/schemas';

import type { PollsController, PublicPollsController } from './controller';

/** Owner `/polls` (session + CSRF, mounted behind the owner guard). */
export function pollsRoutes(controller: PollsController): Router {
  const router = Router();
  router.get('/', validate({ query: pollsQuerySchema }), controller.list);
  router.post('/', validate({ body: pollCreateSchema }), controller.create);
  // Before `/:id`: "slots" is never a poll id.
  router.get('/slots', validate({ query: slotsQuerySchema }), controller.freeSlots);
  router.get('/:id', controller.detail);
  router.patch('/:id', validate({ body: pollUpdateSchema }), controller.update);
  router.post('/:id/cancel', controller.cancel);
  router.get('/:id/url', controller.url);
  router.get('/:id/availability', controller.availability);
  router.post('/:id/finalize', validate({ body: pollFinalizeSchema }), controller.finalize);
  return router;
}

export interface PublicPollLimiters {
  /** Per poll token (the limiter hashes it): one leaked link cannot be hammered from many IPs. */
  token: PolicyLimiter;
  /** Per IP, for reads. */
  ip: PolicyLimiter;
  /** Per IP, for votes and edits (writes fail closed). */
  voteIp: PolicyLimiter;
}

const pathToken = (req: Request) => {
  const { token } = req.params;
  return typeof token === 'string' ? token : '';
};

/**
 * Anonymous poll routes (Phase 11 M4), mounted before `/public/:username/…` (`polls` is a
 * reserved username too). Vote bodies are validated in the controller (the `bot` fields travel
 * beside them).
 */
export function publicPollRoutes(
  controller: PublicPollsController,
  limiters: PublicPollLimiters,
): Router {
  const router = Router();
  const read = (limiter: PolicyLimiter): PolicyLimiter => ({
    ...limiter,
    policy: readOnly(limiter.policy),
  });
  const reads = [rateLimit(read(limiters.token), pathToken), rateLimit(read(limiters.ip), ipKey)];
  const writes = [rateLimit(limiters.token, pathToken), rateLimit(limiters.voteIp, ipKey)];
  router.get('/polls/:token', ...reads, controller.view);
  router.post('/polls/:token/votes', ...writes, controller.vote);
  router.get('/polls/:token/votes/:editToken', ...reads, controller.ownVote);
  router.put(
    '/polls/:token/votes/:editToken',
    ...writes,
    validate({ body: voteUpdateSchema }),
    controller.updateVote,
  );
  return router;
}
