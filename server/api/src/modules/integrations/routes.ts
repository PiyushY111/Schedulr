import { Router } from 'express';
import type { Request } from 'express';
import type { z } from 'zod';

import {
  apiSuccess,
  calendarPatchSchema,
  calendarSettingsSchema,
  destinationSchema,
} from '@scheduler/shared';
import type { CalendarPatch } from '@scheduler/shared';
import type { ApiEnv } from '@scheduler/shared/env';

import { authOf, idParam } from '../../lib/request';
import { rateLimit } from '../../middleware/rate-limit';
import type { RateLimiterRedis } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { CalendarsService } from './calendars.service';
import type { OAuthService } from './oauth.service';

const userKey = (req: Request) => req.auth?.userId ?? 'anonymous';
const text = (value: unknown) =>
  typeof value === 'string' && value.length <= 2048 ? value : undefined;

/**
 * `GET /integrations/google/callback`, reachable without the owner guard: Google redirects here
 * and every outcome (including "not signed in") must become a redirect to the web app, never
 * JSON. The single-use state bound to the signed-in user protects it.
 */
export function integrationsCallbackRoutes(
  oauth: OAuthService,
  env: Pick<ApiEnv, 'WEB_PUBLIC_URL'>,
): Router {
  const router = Router();
  router.get('/callback', async (req, res) => {
    const result = await oauth.handleCallback({
      code: text(req.query.code),
      state: text(req.query.state),
      error: text(req.query.error),
      userId: req.auth?.userId,
    });
    const target = new URL('/app/integrations', env.WEB_PUBLIC_URL);
    if (result.ok) target.searchParams.set('connected', 'google');
    else target.searchParams.set('error', result.error);
    res.redirect(303, target.toString());
  });
  return router;
}

export interface IntegrationsRouteDeps {
  oauth: OAuthService;
  calendars: CalendarsService;
  connectLimiter: RateLimiterRedis;
  refreshLimiter: RateLimiterRedis;
}

/** Owner-only (mounted behind the owner guard at /integrations). */
export function integrationsRoutes({
  oauth,
  calendars,
  connectLimiter,
  refreshLimiter,
}: IntegrationsRouteDeps): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    res.json(apiSuccess(await calendars.overview(authOf(req).userId)));
  });

  router.post('/google/connect', rateLimit(connectLimiter, userKey), async (req, res) => {
    const { userId } = authOf(req);
    res.json(apiSuccess(await oauth.startConnect(userId, undefined)));
  });

  router.delete('/connections/:id', async (req, res) => {
    await oauth.disconnect(authOf(req).userId, idParam(req));
    res.status(204).end();
  });

  router.patch('/calendars/:id', validate({ body: calendarPatchSchema }), async (req, res) => {
    const { userId } = authOf(req);
    res.json(
      apiSuccess(
        await calendars.updateCalendar(userId, idParam(req), req.valid.body as CalendarPatch),
      ),
    );
  });

  router.put('/destination', validate({ body: destinationSchema }), async (req, res) => {
    const { userId } = authOf(req);
    const { calendarId } = req.valid.body as z.infer<typeof destinationSchema>;
    await calendars.setDestination(userId, calendarId);
    res.json(apiSuccess(await calendars.overview(userId)));
  });

  router.patch('/settings', validate({ body: calendarSettingsSchema }), async (req, res) => {
    const { userId } = authOf(req);
    const { googleSendsInvites } = req.valid.body as z.infer<typeof calendarSettingsSchema>;
    res.json(apiSuccess(await calendars.updateSettings(userId, googleSendsInvites)));
  });

  router.post('/refresh', rateLimit(refreshLimiter, userKey), async (req, res) => {
    res.status(202).json(apiSuccess(await calendars.refresh(authOf(req).userId)));
  });

  return router;
}
