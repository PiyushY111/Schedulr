import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { ScheduleCreate, ScheduleUpdate, WeeklyRule } from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';

import { scheduleDetailView, scheduleSummaryView, scheduleView } from './schedules.mapper';
import type { ScheduleService } from './schedules.service';

export function createSchedulesController(schedules: ScheduleService) {
  const list: RequestHandler = async (req, res) => {
    const items = await schedules.list(authOf(req).userId);
    res.json(apiSuccess(items.map(scheduleSummaryView)));
  };

  const create: RequestHandler = async (req, res) => {
    const schedule = await schedules.create(authOf(req).userId, req.valid.body as ScheduleCreate);
    res.status(201).json(apiSuccess(scheduleView(schedule)));
  };

  const get: RequestHandler = async (req, res) => {
    res.json(apiSuccess(scheduleDetailView(await schedules.get(authOf(req).userId, idParam(req)))));
  };

  const update: RequestHandler = async (req, res) => {
    const { userId } = authOf(req);
    const schedule = await schedules.update(userId, idParam(req), req.valid.body as ScheduleUpdate);
    res.json(apiSuccess(scheduleView(schedule)));
  };

  const replaceRules: RequestHandler = async (req, res) => {
    const { rules } = req.valid.body as { rules: WeeklyRule[] };
    res.json(
      apiSuccess({ rules: await schedules.replaceRules(authOf(req).userId, idParam(req), rules) }),
    );
  };

  const setDefault: RequestHandler = async (req, res) => {
    res.json(
      apiSuccess(scheduleView(await schedules.setDefault(authOf(req).userId, idParam(req)))),
    );
  };

  const remove: RequestHandler = async (req, res) => {
    await schedules.delete(authOf(req).userId, idParam(req));
    res.status(204).end();
  };

  return { list, create, get, update, replaceRules, setDefault, remove };
}

export type SchedulesController = ReturnType<typeof createSchedulesController>;
