import type { Request, RequestHandler } from 'express';

import { apiSuccess, externalEventIdSchema } from '@scheduler/shared';
import type { CalendarBlockCreate, CalendarQuery } from '@scheduler/shared';

import { NotFoundError } from '../../lib/errors';
import { authOf } from '../../lib/request';

import type { OwnerCalendarService } from './service';

/** A Google event id that cannot exist names no block: 404, like a malformed `:id`. */
function eventIdParam(req: Request): string {
  const parsed = externalEventIdSchema.safeParse(req.params.externalEventId);
  if (!parsed.success) throw new NotFoundError('Block not found');
  return parsed.data;
}

export function createOwnerCalendarController(calendar: OwnerCalendarService) {
  const range: RequestHandler = async (req, res) => {
    const query = req.valid.query as CalendarQuery;
    res.json(apiSuccess(await calendar.range(authOf(req).userId, query)));
  };

  const today: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await calendar.today(authOf(req).userId)));
  };

  const createBlock: RequestHandler = async (req, res) => {
    const body = req.valid.body as CalendarBlockCreate;
    const result = await calendar.createBlock(authOf(req).userId, body, req.get('Idempotency-Key'));
    // A replayed key answers 200 with the block the first request created.
    res.status(result.created ? 201 : 200).json(apiSuccess(result));
  };

  const deleteBlock: RequestHandler = async (req, res) => {
    await calendar.deleteBlock(authOf(req).userId, eventIdParam(req));
    res.status(204).end();
  };

  const pause: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await calendar.pause(authOf(req).userId)));
  };

  const resume: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await calendar.resume(authOf(req).userId)));
  };

  const blockTomorrow: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await calendar.blockTomorrow(authOf(req).userId)));
  };

  const blockRestOfToday: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await calendar.blockRestOfToday(authOf(req).userId)));
  };

  return {
    range,
    today,
    createBlock,
    deleteBlock,
    pause,
    resume,
    blockTomorrow,
    blockRestOfToday,
  };
}

export type OwnerCalendarController = ReturnType<typeof createOwnerCalendarController>;
