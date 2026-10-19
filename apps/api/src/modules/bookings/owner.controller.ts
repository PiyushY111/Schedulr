import { once } from 'node:events';

import type { RequestHandler } from 'express';

import { toIsoUtc } from '@scheduler/scheduling';
import { apiSuccess } from '@scheduler/shared';
import type {
  AttentionAction,
  EditLocation,
  OwnerBookingsQuery,
  RequestReschedule,
  ResendConfirmation,
} from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { authOf } from '../../lib/request';

import type { BookingService } from './booking.service';
import type { BookingExport } from './export/export.service';
import type { OwnerBookingService } from './owner.service';

/** Phase 10 M3: the owner's actions on one booking (each returns nothing; the detail follows). */
export interface BookingActions {
  requestReschedule: (hostId: string, uid: string, body: RequestReschedule) => Promise<void>;
  markNoShow: (hostId: string, uid: string, attendeeId: string, noShow: boolean) => Promise<void>;
  editLocation: (hostId: string, uid: string, body: EditLocation) => Promise<void>;
  resendConfirmation: (
    hostId: string,
    uid: string,
    audience: ResendConfirmation['audience'],
  ) => Promise<void>;
}

const uidOf = (value: unknown) => (typeof value === 'string' ? value : '');

export function createOwnerBookingsController(
  bookings: OwnerBookingService,
  booker: Pick<BookingService, 'createForOwner'>,
  actions: BookingActions,
  exporter: BookingExport,
  clock: Clock,
) {
  /** Runs an action, then answers with the booking as it is now. */
  const acting =
    (
      run: (hostId: string, uid: string, req: Parameters<RequestHandler>[0]) => Promise<void>,
    ): RequestHandler =>
    async (req, res) => {
      const hostId = authOf(req).userId;
      const uid = uidOf(req.params.uid);
      await run(hostId, uid, req);
      res.json(apiSuccess(await bookings.detail(hostId, uid)));
    };

  const requestReschedule = acting((hostId, uid, req) =>
    actions.requestReschedule(hostId, uid, req.valid.body as RequestReschedule),
  );
  const noShow = acting((hostId, uid, req) =>
    actions.markNoShow(
      hostId,
      uid,
      uidOf(req.params.attendeeId),
      (req.valid.body as { noShow: boolean }).noShow,
    ),
  );
  const editLocation = acting((hostId, uid, req) =>
    actions.editLocation(hostId, uid, req.valid.body as EditLocation),
  );
  const resendConfirmation = acting((hostId, uid, req) =>
    actions.resendConfirmation(hostId, uid, (req.valid.body as ResendConfirmation).audience),
  );

  /**
   * Phase 10 M3: streamed CSV with the list's filters. A client that goes away stops the paging;
   * backpressure waits for the socket to drain.
   */
  const exportCsv: RequestHandler = async (req, res) => {
    const abort = new AbortController();
    req.on('close', () => {
      abort.abort();
    });
    const day = toIsoUtc(clock.now()).slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bookings-${day}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    const query = req.valid.query as OwnerBookingsQuery;
    for await (const chunk of exporter(authOf(req).userId, query, abort.signal)) {
      if (!res.write(chunk)) await once(res, 'drain');
    }
    res.end();
  };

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
    const { reason, scope } = req.valid.body as { reason?: string; scope: 'one' | 'future' };
    res.json(
      apiSuccess(
        await bookings.cancel(authOf(req).userId, uidOf(req.params.uid), reason ?? null, scope),
      ),
    );
  };

  /** Phase 12: one group attendee's seat. */
  const cancelAttendee: RequestHandler = async (req, res) => {
    const { reason } = req.valid.body as { reason?: string };
    res.json(
      apiSuccess(
        await bookings.cancelAttendee(
          authOf(req).userId,
          uidOf(req.params.uid),
          uidOf(req.params.attendeeId),
          reason ?? null,
        ),
      ),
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

  return {
    list,
    create,
    detail,
    cancel,
    cancelAttendee,
    notes,
    resolveAttention,
    requestReschedule,
    noShow,
    editLocation,
    resendConfirmation,
    exportCsv,
  };
}

export type OwnerBookingsController = ReturnType<typeof createOwnerBookingsController>;
