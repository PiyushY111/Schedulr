import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { EventTypeCreate, EventTypeOrder, EventTypeUpdate } from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';

import type { EventTypeViews } from './event-types.mapper';
import type { EventTypeService } from './event-types.service';

export function createEventTypesController(eventTypes: EventTypeService, views: EventTypeViews) {
  const list: RequestHandler = async (req, res) => {
    res.json(apiSuccess((await eventTypes.list(authOf(req).userId)).map(views.eventType)));
  };

  const create: RequestHandler = async (req, res) => {
    const created = await eventTypes.create(authOf(req).userId, req.valid.body as EventTypeCreate);
    res.status(201).json(apiSuccess(views.withSettings(created)));
  };

  const get: RequestHandler = async (req, res) => {
    res.json(
      apiSuccess(views.withSettings(await eventTypes.get(authOf(req).userId, idParam(req)))),
    );
  };

  const update: RequestHandler = async (req, res) => {
    const { userId } = authOf(req);
    const updated = await eventTypes.update(
      userId,
      idParam(req),
      req.valid.body as EventTypeUpdate,
    );
    res.json(apiSuccess(views.eventType(updated)));
  };

  const setActive: RequestHandler = async (req, res) => {
    const { active } = req.valid.body as { active: boolean };
    const updated = await eventTypes.setActive(authOf(req).userId, idParam(req), active);
    res.json(apiSuccess(views.eventType(updated)));
  };

  const duplicate: RequestHandler = async (req, res) => {
    const copy = await eventTypes.duplicate(authOf(req).userId, idParam(req));
    res.status(201).json(apiSuccess(views.withSettings(copy)));
  };

  const remove: RequestHandler = async (req, res) => {
    await eventTypes.delete(authOf(req).userId, idParam(req));
    res.status(204).end();
  };

  const reorder: RequestHandler = async (req, res) => {
    const { ids } = req.valid.body as EventTypeOrder;
    res.json(apiSuccess((await eventTypes.reorder(authOf(req).userId, ids)).map(views.eventType)));
  };

  return { list, create, get, update, setActive, duplicate, remove, reorder };
}

export type EventTypesController = ReturnType<typeof createEventTypesController>;
