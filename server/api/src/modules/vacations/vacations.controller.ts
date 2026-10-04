import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { VacationCreate } from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';

import type { VacationService } from './vacations.service';

export function createVacationsController(vacations: VacationService) {
  const list: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await vacations.list(authOf(req).userId)));
  };

  const create: RequestHandler = async (req, res) => {
    const body = req.valid.body as VacationCreate;
    res.status(201).json(apiSuccess(await vacations.create(authOf(req).userId, body)));
  };

  const remove: RequestHandler = async (req, res) => {
    await vacations.remove(authOf(req).userId, idParam(req));
    res.status(204).end();
  };

  return { list, create, remove };
}

export type VacationsController = ReturnType<typeof createVacationsController>;
