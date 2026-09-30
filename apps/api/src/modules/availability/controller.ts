import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';

import { authOf } from '../../lib/request';
import { holdViewerOf } from '../holds/controller';

import type { PreviewQuery, SlotsQuery } from './schemas';
import type { AvailabilityService } from './service';

export function createAvailabilityController(service: AvailabilityService) {
  /** Browsers must not cache: freshness is kept on the server (versioned per owner). */
  const publicSlots: RequestHandler = async (req, res) => {
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    const [username, eventSlug] = [text(req.params.username), text(req.params.eventSlug)];
    const { result, cache } = await service.publicSlots(
      username,
      eventSlug,
      req.valid.query as SlotsQuery,
      // Other visitors' soft holds are hidden; the viewer's own hold stays visible.
      holdViewerOf(req),
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Cache', cache);
    res.json(apiSuccess(result));
  };

  const preview: RequestHandler = async (req, res) => {
    const result = await service.preview(authOf(req).userId, req.valid.query as PreviewQuery);
    res.setHeader('Cache-Control', 'no-store');
    res.json(apiSuccess(result));
  };

  return { publicSlots, preview };
}

export type AvailabilityController = ReturnType<typeof createAvailabilityController>;
