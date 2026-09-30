import type { Request, RequestHandler } from 'express';

import { apiSuccess, HOLD_SESSION_HEADER, holdSessionSchema } from '@scheduler/shared';
import type { HoldCreate } from '@scheduler/shared';

import { fieldError, NotFoundError } from '../../lib/errors';
import { idParam } from '../../lib/request';

import type { HoldService } from './service';

/** The booking session from `X-Hold-Session` (a v4 UUID); required on hold routes. */
export function holdSessionOf(req: Request): string {
  const parsed = holdSessionSchema.safeParse(req.get(HOLD_SESSION_HEADER));
  if (!parsed.success)
    throw fieldError([HOLD_SESSION_HEADER], 'Send a random v4 UUID in X-Hold-Session');
  return parsed.data;
}

/** The same header on the slots route: optional, and ignored (not an error) when malformed. */
export function holdViewerOf(req: Request): string | null {
  const parsed = holdSessionSchema.safeParse(req.get(HOLD_SESSION_HEADER));
  return parsed.success ? parsed.data : null;
}

export function createHoldsController(holds: HoldService) {
  const create: RequestHandler = async (req, res) => {
    const view = await holds.create(req.valid.body as HoldCreate, holdSessionOf(req));
    res.status(201).json(apiSuccess(view));
  };

  const release: RequestHandler = async (req, res) => {
    const session = holdSessionOf(req);
    let holdId: string;
    try {
      holdId = idParam(req, 'holdId');
    } catch {
      throw new NotFoundError('Hold not found');
    }
    await holds.release(holdId, session);
    res.status(204).end();
  };

  return { create, release };
}

export type HoldsController = ReturnType<typeof createHoldsController>;
