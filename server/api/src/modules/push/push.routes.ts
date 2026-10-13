import { Router } from 'express';
import type { RequestHandler } from 'express';

import { apiSuccess, pushSubscriptionSchema, pushUnsubscribeSchema } from '@scheduler/shared';
import type { PushSubscriptionInput } from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { PushService } from './push.service';

const userKey = (req: { auth?: { userId: string } }) => req.auth?.userId ?? 'anonymous';

/** Owner-only `/push` (Phase 10 M4), behind the owner guard and CSRF. */
export function pushRoutes(push: PushService, testLimiter: PolicyLimiter): Router {
  const publicKey: RequestHandler = (_req, res) => {
    res.json(apiSuccess(push.publicKey()));
  };
  const devices: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await push.devices(authOf(req).userId)));
  };
  const subscribe: RequestHandler = async (req, res) => {
    const view = await push.subscribe(
      authOf(req).userId,
      req.valid.body as PushSubscriptionInput,
      req.get('User-Agent'),
    );
    res.status(201).json(apiSuccess(view));
  };
  const unsubscribe: RequestHandler = async (req, res) => {
    await push.unsubscribe(authOf(req).userId, (req.valid.body as { endpoint: string }).endpoint);
    res.status(204).end();
  };
  const remove: RequestHandler = async (req, res) => {
    await push.removeDevice(authOf(req).userId, idParam(req));
    res.status(204).end();
  };
  const test: RequestHandler = async (req, res) => {
    await push.sendTest(authOf(req).userId);
    res.status(202).json(apiSuccess({ queued: true }));
  };

  const router = Router();
  router.get('/public-key', publicKey);
  router.get('/subscriptions', devices);
  router.post('/subscriptions', validate({ body: pushSubscriptionSchema }), subscribe);
  router.delete('/subscriptions', validate({ body: pushUnsubscribeSchema }), unsubscribe);
  router.delete('/subscriptions/:id', remove);
  router.post('/test', rateLimit(testLimiter, userKey), test);
  return router;
}
