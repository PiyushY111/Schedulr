import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { OwnerBookingsQuery } from '@scheduler/shared';

import { authOf } from '../../lib/request';

import type { OwnerBookingService } from './owner.service';

const uidOf = (value: unknown) => (typeof value === 'string' ? value : '');

export function createOwnerBookingsController(bookings: OwnerBookingService) {
  const list: RequestHandler = async (req, res) => {
    const { items, nextCursor, counts } = await bookings.list(
      authOf(req).userId,
      req.valid.query as OwnerBookingsQuery,
    );
    res.json(apiSuccess(items, { nextCursor, counts }));
  };

  const detail: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await bookings.detail(authOf(req).userId, uidOf(req.params.uid))));
  };

  const cancel: RequestHandler = async (req, res) => {
    const { reason } = req.valid.body as { reason?: string };
    res.json(
      apiSuccess(await bookings.cancel(authOf(req).userId, uidOf(req.params.uid), reason ?? null)),
    );
  };

  const notes: RequestHandler = async (req, res) => {
    const { ownerNotes } = req.valid.body as { ownerNotes: string | null };
    res.json(
      apiSuccess(await bookings.setNotes(authOf(req).userId, uidOf(req.params.uid), ownerNotes)),
    );
  };

  return { list, detail, cancel, notes };
}

export type OwnerBookingsController = ReturnType<typeof createOwnerBookingsController>;
