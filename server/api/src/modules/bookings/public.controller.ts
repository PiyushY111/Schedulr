import type { RequestHandler } from 'express';

import { apiSuccess, IDEMPOTENCY_KEY_HEADER } from '@scheduler/shared';

import { holdViewerOf } from '../holds/controller';

import type { BookingService } from './booking.service';
import type { IcsService } from './ics.service';

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export function createPublicBookingsController(bookings: BookingService, ics: IcsService) {
  const create: RequestHandler = async (req, res) => {
    const confirmation = await bookings.create({
      username: text(req.params.username),
      slug: text(req.params.eventSlug),
      body: req.body as unknown,
      idempotencyKey: req.get(IDEMPOTENCY_KEY_HEADER),
      holdSession: holdViewerOf(req),
    });
    res.setHeader('Cache-Control', 'no-store');
    // The body carries the manage link (a secret): never leak it through a Referer.
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.status(201).json(apiSuccess(confirmation));
  };

  const download: RequestHandler = async (req, res) => {
    const file = await ics.download(
      text(req.params.uid),
      typeof req.query.token === 'string' ? req.query.token : undefined,
    );
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="meeting.ics"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.send(file);
  };

  return { create, download };
}

export type PublicBookingsController = ReturnType<typeof createPublicBookingsController>;
