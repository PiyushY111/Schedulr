import type { RequestHandler } from 'express';

import { apiSuccess, IDEMPOTENCY_KEY_HEADER } from '@scheduler/shared';

import { clientIp } from '../../lib/ip';
import { holdViewerOf } from '../holds/controller';

import type { BookingService } from './booking.service';
import type { IcsService } from './ics.service';

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Splits the bot-protection fields (Phase 8 M2) from the booking itself. */
function splitBot(body: unknown): { booking: unknown; bot: unknown } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { booking: body, bot: undefined };
  }
  const { bot, ...booking } = body as Record<string, unknown>;
  return { booking, bot };
}

export function createPublicBookingsController(bookings: BookingService, ics: IcsService) {
  const create: RequestHandler = async (req, res) => {
    const { booking, bot } = splitBot(req.body);
    const confirmation = await bookings.create({
      username: text(req.params.username),
      slug: text(req.params.eventSlug),
      body: booking,
      bot,
      clientIp: clientIp(req),
      idempotencyKey: req.get(IDEMPOTENCY_KEY_HEADER),
      holdSession: holdViewerOf(req),
    });
    res.setHeader('Cache-Control', 'no-store');
    // The body carries the manage link (a secret): never leak it through a Referer.
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.status(201).json(apiSuccess(confirmation));
  };

  /** Phase 13 M5: which dates of a series are free right now (nothing is held or booked). */
  const previewSeries: RequestHandler = async (req, res) => {
    const preview = await bookings.previewSeries(
      text(req.params.username),
      text(req.params.eventSlug),
      req.body,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json(apiSuccess(preview));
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

  return { create, previewSeries, download };
}

export type PublicBookingsController = ReturnType<typeof createPublicBookingsController>;
