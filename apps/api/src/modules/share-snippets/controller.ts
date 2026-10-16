import type { Request, RequestHandler } from 'express';

import {
  apiSuccess,
  IDEMPOTENCY_KEY_HEADER,
  SHARE_SNIPPET_TOKEN_FIELD,
  SINGLE_USE_TOKEN_FIELD,
} from '@scheduler/shared';
import type { SnippetCreate, SnippetsQuery } from '@scheduler/shared';

import { fieldError } from '../../lib/errors';
import { clientIp } from '../../lib/ip';
import { authOf, idParam } from '../../lib/request';
import type { PreviewQuery } from '../availability/schemas';
import type { BookingService } from '../bookings/booking.service';
import type { BotGuard } from '../bookings/bot-guard';

import type { ShareSnippetService } from './service';

const pathToken = (req: Request) => {
  const { token } = req.params;
  return typeof token === 'string' ? token : '';
};

/** Snippet pages carry a credential in the URL: never cached, never indexed, never in a Referer. */
function privateHeaders(res: Parameters<RequestHandler>[1]) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
}

/** Owner `/share-snippets` (session + CSRF). */
export function createShareSnippetsController(snippets: ShareSnippetService) {
  const create: RequestHandler = async (req, res) => {
    const created = await snippets.create(authOf(req).userId, req.valid.body as SnippetCreate);
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(apiSuccess(created));
  };

  const list: RequestHandler = async (req, res) => {
    const page = await snippets.list(authOf(req).userId, req.valid.query as SnippetsQuery);
    res.setHeader('Cache-Control', 'no-store');
    res.json(apiSuccess(page));
  };

  const freeSlots: RequestHandler = async (req, res) => {
    res.json(
      apiSuccess(await snippets.freeSlots(authOf(req).userId, req.valid.query as PreviewQuery)),
    );
  };

  const revoke: RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(apiSuccess(await snippets.revoke(authOf(req).userId, idParam(req, 'id'))));
  };

  return { create, list, freeSlots, revoke };
}

export type ShareSnippetsController = ReturnType<typeof createShareSnippetsController>;

/** Splits the snippet token and the bot fields (Phase 8 M2) from the booking itself. */
function splitSnippetBody(body: unknown): { booking: unknown; bot: unknown; token: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { booking: body, bot: undefined, token: '' };
  const { bot, [SHARE_SNIPPET_TOKEN_FIELD]: token, ...booking } = body as Record<string, unknown>;
  return { booking, bot, token: typeof token === 'string' ? token : '' };
}

/** Whether a `POST /public/bookings` body is a snippet booking (else the single-use link route). */
export const isSnippetBooking = (req: Request): boolean =>
  typeof req.body === 'object' &&
  req.body !== null &&
  SHARE_SNIPPET_TOKEN_FIELD in (req.body as Record<string, unknown>);

/** The token a snippet booking carries (for the per-token rate limit). */
export const snippetBodyToken = (req: Request): string => splitSnippetBody(req.body).token;

/** Anonymous `GET /public/q/:token` and snippet bookings on `POST /public/bookings` (Phase 11 M6). */
export function createPublicSnippetsController(
  snippets: Pick<ShareSnippetService, 'page'>,
  bookings: Pick<BookingService, 'createWithSnippet'>,
  botGuard: Pick<BotGuard, 'challengeFor'>,
) {
  const page: RequestHandler = async (req, res) => {
    const view = await snippets.page(pathToken(req));
    const botCheck = botGuard.challengeFor(view.host.username, view.event.slug);
    privateHeaders(res);
    res.json(apiSuccess(botCheck === null ? view : { ...view, botCheck }));
  };

  const book: RequestHandler = async (req, res) => {
    const { booking, bot, token } = splitSnippetBody(req.body);
    if (token === '') throw fieldError([SHARE_SNIPPET_TOKEN_FIELD], 'Send the link token');
    if (SINGLE_USE_TOKEN_FIELD in (booking as Record<string, unknown>))
      throw fieldError([SINGLE_USE_TOKEN_FIELD], 'Book through one link at a time');
    const confirmation = await bookings.createWithSnippet({
      token,
      body: booking,
      bot,
      clientIp: clientIp(req),
      idempotencyKey: req.get(IDEMPOTENCY_KEY_HEADER),
    });
    privateHeaders(res);
    res.status(201).json(apiSuccess(confirmation));
  };

  return { page, book };
}

export type PublicSnippetsController = ReturnType<typeof createPublicSnippetsController>;
