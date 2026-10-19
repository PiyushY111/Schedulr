import type { Request, RequestHandler, Response } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { BulkApproval } from '@scheduler/shared';

import { authOf } from '../../lib/request';
import type { OwnerBookingService } from '../bookings/owner.service';

import type { ApprovalAction, ApprovalService } from './approvals.service';

const param = (req: Request, name: string) => {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
};

/** The token is in the path: no Referer, no caching, no indexing. */
const privately = (res: Response) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
};

/** Phase 12 M2: the owner's approve/decline endpoints and the public one-click link pages. */
export function createApprovalsController(
  approvals: ApprovalService,
  bookings: Pick<OwnerBookingService, 'detail'>,
) {
  /** Decides, then answers with the booking as it is now (like every owner action). */
  const deciding =
    (action: ApprovalAction): RequestHandler =>
    async (req, res) => {
      const hostId = authOf(req).userId;
      const uid = param(req, 'uid');
      const attendeeId = req.params.attendeeId === undefined ? undefined : param(req, 'attendeeId');
      const { reason } = (req.valid.body ?? {}) as { reason?: string };
      await approvals.decideOwned(hostId, { uid, attendeeId }, action, reason ?? null);
      res.json(apiSuccess(await bookings.detail(hostId, uid)));
    };

  const bulk: RequestHandler = async (req, res) => {
    const results = await approvals.bulk(authOf(req).userId, req.valid.body as BulkApproval);
    res.json(apiSuccess(results));
  };

  const view: RequestHandler = async (req, res) => {
    const page = await approvals.view(param(req, 'token'));
    privately(res);
    res.json(apiSuccess(page));
  };

  const act: RequestHandler = async (req, res) => {
    const { reason } = req.valid.body as { reason?: string };
    const page = await approvals.act(param(req, 'token'), reason ?? null);
    privately(res);
    res.json(apiSuccess(page));
  };

  return { approve: deciding('approve'), decline: deciding('decline'), bulk, view, act };
}

export type ApprovalsController = ReturnType<typeof createApprovalsController>;
