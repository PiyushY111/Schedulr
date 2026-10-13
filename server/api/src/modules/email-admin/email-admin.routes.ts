import { Router } from 'express';
import type { RequestHandler } from 'express';

import {
  alertsQuerySchema,
  apiSuccess,
  emailMessagesQuerySchema,
  emailStatsQuerySchema,
  suppressionCreateSchema,
  suppressionDeleteQuerySchema,
  suppressionsQuerySchema,
  testSendRequestSchema,
} from '@scheduler/shared';
import type {
  EmailMessagesQuery,
  EmailStatsQuery,
  SuppressionCreate,
  SuppressionsQuery,
  TestSendRequest,
} from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { MessagesService } from './messages.service';
import type { StatsService } from './stats.service';
import type { SuppressionsService } from './suppressions.service';
import type { TestSendService } from './test-send.service';

export interface EmailAdminRoutesDeps {
  messages: MessagesService;
  suppressions: SuppressionsService;
  testSend: TestSendService;
  stats: StatsService;
  resendLimiter: PolicyLimiter;
  /** The Phase 8 re-auth guard (removing a suppression; test mail to another address). */
  recentAuth: RequestHandler;
}

const userKey = (req: { auth?: { userId: string } }) => req.auth?.userId ?? 'anonymous';

/** Owner-only `/email` (Phase 10 M6): message log, test send, suppressions. */
export function emailAdminRoutes(deps: EmailAdminRoutesDeps): Router {
  const { messages, suppressions, testSend, stats, recentAuth } = deps;

  const list: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await messages.list(req.valid.query as EmailMessagesQuery)));
  };
  const detail: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await messages.detail(idParam(req))));
  };
  const headers: RequestHandler = async (req, res) => {
    const text = await messages.headers(idParam(req));
    res.type('text/plain; charset=utf-8').set('Cache-Control', 'no-store').send(text);
  };
  const resend: RequestHandler = async (req, res) => {
    res.status(202).json(apiSuccess(await messages.resend(idParam(req))));
  };
  const templates: RequestHandler = (_req, res) => {
    res.json(apiSuccess(testSend.templates()));
  };
  /** Mail to the owner's own address is fine; any other address needs a fresh sign-in. */
  const otherAddressNeedsReauth: RequestHandler = (req, res, next) => {
    const to = (req.body as { to?: unknown } | undefined)?.to;
    if (to === undefined) {
      next();
      return;
    }
    recentAuth(req, res, next);
  };
  const sendTest: RequestHandler = async (req, res) => {
    const result = await testSend.send(authOf(req).userId, req.valid.body as TestSendRequest);
    res.status(202).json(apiSuccess(result));
  };
  const listSuppressions: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await suppressions.list(req.valid.query as SuppressionsQuery)));
  };
  const addSuppression: RequestHandler = async (req, res) => {
    const { email } = req.valid.body as SuppressionCreate;
    res.status(201).json(apiSuccess(await suppressions.add(email)));
  };
  const removeSuppression: RequestHandler = async (req, res) => {
    const { confirmComplaint } = req.valid.query as { confirmComplaint?: boolean };
    await suppressions.remove(authOf(req).userId, idParam(req), { confirmComplaint });
    res.status(204).end();
  };

  const statsHandler: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await stats.stats(req.valid.query as EmailStatsQuery)));
  };
  const alerts: RequestHandler = async (req, res) => {
    const { state } = req.valid.query as { state: 'open' | 'resolved' };
    res.json(apiSuccess(await stats.alerts(state)));
  };

  const router = Router();
  router.get('/stats', validate({ query: emailStatsQuerySchema }), statsHandler);
  router.get('/alerts', validate({ query: alertsQuerySchema }), alerts);
  router.get('/messages', validate({ query: emailMessagesQuerySchema }), list);
  router.get('/messages/:id', detail);
  router.get('/messages/:id/headers', headers);
  router.post('/messages/:id/resend', rateLimit(deps.resendLimiter, userKey), resend);
  router.get('/test-send/templates', templates);
  router.post(
    '/test-send',
    otherAddressNeedsReauth,
    validate({ body: testSendRequestSchema }),
    sendTest,
  );
  router.get('/suppressions', validate({ query: suppressionsQuerySchema }), listSuppressions);
  router.post('/suppressions', validate({ body: suppressionCreateSchema }), addSuppression);
  router.delete(
    '/suppressions/:id',
    recentAuth,
    validate({ query: suppressionDeleteQuerySchema }),
    removeSuppression,
  );
  return router;
}
