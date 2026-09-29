import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { EventSettings } from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';

import type { EventSettingsService } from './event-settings.service';

export function createEventSettingsController(settings: EventSettingsService) {
  const get: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await settings.get(authOf(req).userId, idParam(req))));
  };

  const replace: RequestHandler = async (req, res) => {
    const { userId } = authOf(req);
    const saved = await settings.replace(userId, idParam(req), req.valid.body as EventSettings);
    res.json(apiSuccess(saved));
  };

  return { get, replace };
}

export type EventSettingsController = ReturnType<typeof createEventSettingsController>;
