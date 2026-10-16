import { Router } from 'express';
import type { RequestHandler } from 'express';

import { apiSuccess, notificationPreferencesSchema } from '@scheduler/shared';
import type { NotificationPreferencesInput } from '@scheduler/shared';

import { authOf } from '../../lib/request';
import { validate } from '../../middleware/validate';

import type { NotificationPreferencesService } from './notification-preferences.service';

/** Owner-only `/notification-preferences` (Phase 10 M5), behind the owner guard and CSRF. */
export function notificationPreferencesRoutes(service: NotificationPreferencesService): Router {
  const get: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await service.get(authOf(req).userId)));
  };
  const put: RequestHandler = async (req, res) => {
    const view = await service.update(
      authOf(req).userId,
      req.valid.body as NotificationPreferencesInput,
    );
    res.json(apiSuccess(view));
  };

  const router = Router();
  router.get('/', get);
  router.put('/', validate({ body: notificationPreferencesSchema }), put);
  return router;
}
