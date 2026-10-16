import { Router } from 'express';
import { z } from 'zod';

import {
  NOTIFICATION_TRIGGERS,
  templatePreviewSchema,
  templateScopeQuerySchema,
  templateSlotSchema,
  templateUpsertSchema,
} from '@scheduler/shared';

import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { NotificationTemplatesController } from './notification-templates.controller';

const triggerParams = z.strictObject({ trigger: z.enum(NOTIFICATION_TRIGGERS) });
const userKey = (req: { auth?: { userId: string } }) => req.auth?.userId ?? 'anonymous';

/** Owner-only (mounted behind the owner guard and CSRF at /notification-templates). */
export function notificationTemplatesRoutes(
  controller: NotificationTemplatesController,
  previewLimiter: PolicyLimiter,
): Router {
  const router = Router();
  router.get('/', validate({ query: templateScopeQuerySchema }), controller.overview);
  router.get(
    '/defaults/:trigger/:audience',
    validate({ params: templateSlotSchema }),
    controller.defaults,
  );
  router.get(
    '/variables/:trigger',
    validate({ params: triggerParams, query: templateScopeQuerySchema }),
    controller.variables,
  );
  // Before /:trigger/:audience so `preview` is never read as a trigger. Renders, never sends.
  router.post(
    '/preview',
    rateLimit(previewLimiter, userKey),
    validate({ body: templatePreviewSchema }),
    controller.preview,
  );
  router.put(
    '/:trigger/:audience',
    validate({
      params: templateSlotSchema,
      query: templateScopeQuerySchema,
      body: templateUpsertSchema,
    }),
    controller.save,
  );
  router.delete(
    '/:trigger/:audience',
    validate({ params: templateSlotSchema, query: templateScopeQuerySchema }),
    controller.reset,
  );
  return router;
}
