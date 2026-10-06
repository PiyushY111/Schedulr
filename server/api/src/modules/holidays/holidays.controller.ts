import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { HolidayImport, HolidayQuery } from '@scheduler/shared';

import { authOf } from '../../lib/request';

import type { HolidayService } from './holidays.service';

export function createHolidaysController(holidays: HolidayService) {
  const countries: RequestHandler = (_req, res) => {
    res.json(apiSuccess(holidays.countries()));
  };

  const preview: RequestHandler = async (req, res) => {
    const query = req.valid.query as HolidayQuery;
    res.json(apiSuccess(await holidays.preview(authOf(req).userId, query)));
  };

  const importHolidays: RequestHandler = async (req, res) => {
    const body = req.valid.body as HolidayImport;
    res.json(apiSuccess(await holidays.import(authOf(req).userId, body)));
  };

  const remove: RequestHandler = async (req, res) => {
    const query = req.valid.query as HolidayQuery;
    res.json(apiSuccess(await holidays.remove(authOf(req).userId, query)));
  };

  return { countries, preview, importHolidays, remove };
}

export type HolidaysController = ReturnType<typeof createHolidaysController>;
