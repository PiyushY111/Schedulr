import type { RequestHandler, Response } from 'express';

import { apiSuccess, IDEMPOTENCY_KEY_HEADER } from '@scheduler/shared';
import type { SeriesCancel } from '@scheduler/shared';

import type { SlotsQuery } from '../availability/schemas';

import type { ManageService } from './manage.service';

const tokenOf = (value: unknown) => (typeof value === 'string' ? value : '');

/** The token is in the path: never let it leak through a Referer or a cache. */
const privately = (res: Response) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
};

export function createManageController(manage: ManageService) {
  const view: RequestHandler = async (req, res) => {
    const result = await manage.view(tokenOf(req.params.token));
    privately(res);
    res.json(apiSuccess(result));
  };

  const reschedule: RequestHandler = async (req, res) => {
    const result = await manage.reschedule(
      tokenOf(req.params.token),
      req.body as unknown,
      req.get(IDEMPOTENCY_KEY_HEADER),
    );
    privately(res);
    res.status(201).json(apiSuccess(result));
  };

  const cancel: RequestHandler = async (req, res) => {
    const result = await manage.cancel(tokenOf(req.params.token), req.body as unknown);
    privately(res);
    res.json(apiSuccess(result));
  };

  /** Phase 13 M5: cancel one date of the invitee's series, or every later one. */
  const cancelSeries: RequestHandler = async (req, res) => {
    const result = await manage.cancelSeries(
      tokenOf(req.params.token),
      req.valid.body as SeriesCancel,
    );
    privately(res);
    res.json(apiSuccess(result));
  };

  /** Phase 11: reschedule slots through the manage token (hidden and link events too). */
  const slots: RequestHandler = async (req, res) => {
    const result = await manage.slots(tokenOf(req.params.token), req.valid.query as SlotsQuery);
    privately(res);
    res.json(apiSuccess(result));
  };

  return { view, reschedule, cancel, cancelSeries, slots };
}

export type ManageController = ReturnType<typeof createManageController>;
