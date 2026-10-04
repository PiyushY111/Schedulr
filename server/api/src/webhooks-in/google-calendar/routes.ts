import { Router } from 'express';
import type { Request, RequestHandler } from 'express';
import type { Logger } from 'pino';

import { enqueueIncrementalSync } from '@scheduler/jobs';

import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';

import type { CalendarWebhookRepository } from './repository';
import { parseNotification, verifyChannel } from './verify';

export const GOOGLE_CALENDAR_WEBHOOK_PATH = '/api/v1/webhooks-in/google/calendar';

interface CalendarSyncQueue {
  readonly name: 'calendar-sync';
  add(name: string, data: unknown, opts?: object): Promise<unknown>;
}

export interface GoogleCalendarWebhookDeps {
  repository: Pick<CalendarWebhookRepository, 'findByChannel' | 'recordNotification'>;
  queue: CalendarSyncQueue;
  /** `webhooks-in` (Phase 8 M1): per channel, so one noisy channel cannot starve the rest. */
  limiter: PolicyLimiter;
  logger: Logger;
}

/** Google sends no body; plain status codes are all it reads (non-2xx makes it retry). */
const answer =
  (status: number): RequestHandler =>
  (_req, res) => {
    res.status(status).end();
  };

const channelKey = (req: Request) => req.get('x-goog-channel-id') ?? ipKey(req);

/**
 * Phase 9 M1 Google Calendar push notifications. Mounted before the JSON parser, the session and
 * CSRF (app.ts): Google sends neither cookies nor a body. Verified by the per-channel token and
 * resource id, answered at once: the only work is one queued, coalesced incremental sync.
 */
export function googleCalendarWebhookRoutes({
  repository,
  queue,
  limiter,
  logger,
}: GoogleCalendarWebhookDeps): Router {
  const router = Router();

  router.post('/', rateLimit(limiter, channelKey), async (req, res, next) => {
    const notification = parseNotification(req.headers);
    if (notification === null) {
      answer(400)(req, res, next);
      return;
    }
    const stored = await repository.findByChannel(notification.channelId);
    if (stored === null) {
      // A replaced or forgotten channel still firing: normal after a renewal.
      logger.debug({ channelId: notification.channelId }, 'Notification for an unknown channel');
      answer(404)(req, res, next);
      return;
    }
    if (!verifyChannel(notification, stored)) {
      // Never the token itself.
      logger.warn(
        { channelId: notification.channelId },
        'Calendar notification failed verification',
      );
      answer(403)(req, res, next);
      return;
    }
    if (notification.state !== 'sync') {
      const fresh = await repository.recordNotification(
        stored.calendarId,
        notification.messageNumber,
      );
      if (fresh) await enqueueIncrementalSync(queue, stored.calendarId);
    }
    answer(200)(req, res, next);
  });

  return router;
}
