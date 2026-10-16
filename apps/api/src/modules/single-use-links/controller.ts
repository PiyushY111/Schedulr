import type { Request, RequestHandler } from 'express';

import { apiSuccess, IDEMPOTENCY_KEY_HEADER, SINGLE_USE_TOKEN_FIELD } from '@scheduler/shared';
import type { LinkCreate, LinksQuery, OneOffCreate } from '@scheduler/shared';

import { fieldError } from '../../lib/errors';
import { clientIp } from '../../lib/ip';
import { authOf, idParam } from '../../lib/request';
import type { SlotsQuery } from '../availability/schemas';
import type { BookingService } from '../bookings/booking.service';
import type { BotGuard } from '../bookings/bot-guard';

import type { SingleUseLinkService } from './service';

const pathToken = (req: Request) => {
  const { token } = req.params;
  return typeof token === 'string' ? token : '';
};

/** Link pages carry a secret in the URL: never cached, never indexed, never in a Referer. */
function privateHeaders(res: Parameters<RequestHandler>[1]) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
}

/** Owner `/links` (session + CSRF). */
export function createLinksController(links: SingleUseLinkService) {
  const create: RequestHandler = async (req, res) => {
    const created = await links.create(authOf(req).userId, req.valid.body as LinkCreate);
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(apiSuccess(created));
  };

  const list: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await links.list(authOf(req).userId, req.valid.query as LinksQuery)));
  };

  const url: RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(apiSuccess(await links.url(authOf(req).userId, idParam(req, 'id'))));
  };

  const revoke: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await links.revoke(authOf(req).userId, idParam(req, 'id'))));
  };

  const duplicate: RequestHandler = async (req, res) => {
    const created = await links.duplicate(authOf(req).userId, idParam(req, 'id'));
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(apiSuccess(created));
  };

  /** Phase 11 M3 `POST /one-off-meetings`. */
  const createOneOff: RequestHandler = async (req, res) => {
    const created = await links.createOneOff(authOf(req).userId, req.valid.body as OneOffCreate);
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(apiSuccess(created));
  };

  return { create, list, url, revoke, duplicate, createOneOff };
}

export type LinksController = ReturnType<typeof createLinksController>;

/** Splits the link token and the bot fields (Phase 8 M2) from the booking itself. */
function splitLinkBody(body: unknown): { booking: unknown; bot: unknown; token: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { booking: body, bot: undefined, token: '' };
  const { bot, [SINGLE_USE_TOKEN_FIELD]: token, ...booking } = body as Record<string, unknown>;
  return { booking, bot, token: typeof token === 'string' ? token : '' };
}

/** Anonymous `/public/links/*` and `POST /public/bookings` (Phase 11 M2). */
export function createPublicLinksController(
  links: SingleUseLinkService,
  bookings: Pick<BookingService, 'createWithLink'>,
  botGuard: Pick<BotGuard, 'challengeFor'>,
) {
  const page: RequestHandler = async (req, res) => {
    const view = await links.page(pathToken(req));
    const botCheck = botGuard.challengeFor(view.host.username, view.event.slug);
    privateHeaders(res);
    res.json(apiSuccess(botCheck === null ? view : { ...view, botCheck }));
  };

  const slots: RequestHandler = async (req, res) => {
    const result = await links.slots(pathToken(req), req.valid.query as SlotsQuery);
    privateHeaders(res);
    res.json(apiSuccess(result));
  };

  const book: RequestHandler = async (req, res) => {
    const { booking, bot, token } = splitLinkBody(req.body);
    if (token === '') throw fieldError([SINGLE_USE_TOKEN_FIELD], 'Send the link token');
    const confirmation = await bookings.createWithLink({
      token,
      body: booking,
      bot,
      clientIp: clientIp(req),
      idempotencyKey: req.get(IDEMPOTENCY_KEY_HEADER),
    });
    privateHeaders(res);
    res.status(201).json(apiSuccess(confirmation));
  };

  return { page, slots, book };
}

export type PublicLinksController = ReturnType<typeof createPublicLinksController>;

/** The token a booking request carries (for the per-token rate limit). */
export const bodyToken = (req: Request): string => splitLinkBody(req.body).token;
