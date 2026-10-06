import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { AttentionAction, OwnerBookingsQuery } from '@scheduler/shared';

import { authOf } from '../../lib/request';

import type { BookingService } from './booking.service';
import type { OwnerBookingService } from './owner.service';

const uidOf = (value: unknown) => (typeof value === 'string' ? value : '');

export function createOwnerBookingsController(
  bookings: OwnerBookingService,
  booker: Pick<BookingService, 'createForOwner'>,
) {
  /** Phase 9 M9: the owner books someone (the body is validated against the event's form). */
  const create: RequestHandler = async (req, res) => {
    const confirmation = await booker.createForOwner({
      ownerId: authOf(req).userId,
      body: req.body as unknown,
      idempotencyKey: req.get('Idempotency-Key'),
    });
    res.status(201).json(apiSuccess(confirmation));
  };

  const list: RequestHandler = async (req, res) => {
    const { items, nextCursor, counts, attention } = await bookings.list(
      authOf(req).userId,
      req.valid.query as OwnerBookingsQuery,
    );
    // Phase 9 M3: `counts.needsAttention` feeds the "Needs attention" filter badge.
    res.json(apiSuccess(items, { nextCursor, counts: { ...counts, needsAttention: attention } }));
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

  const resolveAttention: RequestHandler = async (req, res) => {
    const { action } = req.valid.body as { action: AttentionAction };
    res.json(
      apiSuccess(
        await bookings.resolveAttention(authOf(req).userId, uidOf(req.params.uid), action),
      ),
    );
  };

  return { list, create, detail, cancel, notes, resolveAttention };
}

export type OwnerBookingsController = ReturnType<typeof createOwnerBookingsController>;
