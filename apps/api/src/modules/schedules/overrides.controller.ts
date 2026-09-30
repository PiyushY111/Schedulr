import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { OverrideBulk, OverrideDates, OverrideRangeQuery } from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';

import type { OverrideService } from './overrides.service';

export function createOverridesController(overrides: OverrideService) {
  const list: RequestHandler = async (req, res) => {
    const { from, to } = req.valid.query as OverrideRangeQuery;
    res.json(apiSuccess(await overrides.list(authOf(req).userId, idParam(req), from, to)));
  };

  const bulk: RequestHandler = async (req, res) => {
    const body = req.valid.body as OverrideBulk;
    res.json(apiSuccess(await overrides.bulk(authOf(req).userId, idParam(req), body)));
  };

  const deleteOne: RequestHandler = async (req, res) => {
    const { userId } = authOf(req);
    await overrides.deleteOne(userId, idParam(req), idParam(req, 'overrideId'));
    res.status(204).end();
  };

  const deleteByDates: RequestHandler = async (req, res) => {
    const { dates } = req.valid.body as OverrideDates;
    res.json(apiSuccess(await overrides.deleteByDates(authOf(req).userId, idParam(req), dates)));
  };

  return { list, bulk, deleteOne, deleteByDates };
}

export type OverridesController = ReturnType<typeof createOverridesController>;
