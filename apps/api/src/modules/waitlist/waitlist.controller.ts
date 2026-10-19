import type { Request, RequestHandler, Response } from 'express';

import {
  apiSuccess,
  IDEMPOTENCY_KEY_HEADER,
  SHARE_SNIPPET_TOKEN_FIELD,
  SINGLE_USE_TOKEN_FIELD,
  WAITLIST_TOKEN_FIELD,
} from '@scheduler/shared';

import { fieldError } from '../../lib/errors';
import { clientIp } from '../../lib/ip';
import { authOf, idParam } from '../../lib/request';
import type { BookingService } from '../bookings/booking.service';

import type { WaitlistService } from './waitlist.service';

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Pages reached by a credential in the URL: never cached, indexed or sent in a Referer. */
function privately(res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
}

/** Splits the bot fields (Phase 8 M2) and the claim token from the body. */
function splitBody(body: unknown): { rest: unknown; bot: unknown; token: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { rest: body, bot: undefined, token: '' };
  const { bot, [WAITLIST_TOKEN_FIELD]: token, ...rest } = body as Record<string, unknown>;
  return { rest, bot, token: typeof token === 'string' ? token : '' };
}

/** Whether a `POST /public/bookings` body claims a waitlist offer (else the next link router). */
export const isWaitlistBooking = (req: Request): boolean =>
  typeof req.body === 'object' &&
  req.body !== null &&
  WAITLIST_TOKEN_FIELD in (req.body as Record<string, unknown>);

/** The claim token a waitlist booking carries (for the per-token rate limit). */
export const waitlistBodyToken = (req: Request): string => splitBody(req.body).token;

/** Anonymous waitlist routes (Phase 13 M6): join, leave by link, the claim page and claiming. */
export function createPublicWaitlistController(
  waitlist: Pick<WaitlistService, 'join' | 'leaveView' | 'leave' | 'offerView'>,
  bookings: Pick<BookingService, 'createWithWaitlist'>,
) {
  const join: RequestHandler = async (req, res) => {
    const { rest, bot } = splitBody(req.body);
    const joined = await waitlist.join({
      username: text(req.params.username),
      slug: text(req.params.eventSlug),
      body: rest,
      bot,
      ip: clientIp(req),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(apiSuccess(joined));
  };

  const leaveView: RequestHandler = async (req, res) => {
    const view = await waitlist.leaveView(text(req.params.token));
    privately(res);
    res.json(apiSuccess(view));
  };

  const leave: RequestHandler = async (req, res) => {
    const view = await waitlist.leave(text(req.params.token));
    privately(res);
    res.json(apiSuccess(view));
  };

  const offer: RequestHandler = async (req, res) => {
    const view = await waitlist.offerView(text(req.params.token));
    privately(res);
    res.json(apiSuccess(view));
  };

  const claim: RequestHandler = async (req, res) => {
    const { rest, bot, token } = splitBody(req.body);
    if (token === '') throw fieldError([WAITLIST_TOKEN_FIELD], 'Send the claim token');
    const fields = rest as Record<string, unknown>;
    if (SINGLE_USE_TOKEN_FIELD in fields || SHARE_SNIPPET_TOKEN_FIELD in fields)
      throw fieldError([WAITLIST_TOKEN_FIELD], 'Book through one link at a time');
    const confirmation = await bookings.createWithWaitlist({
      token,
      body: rest,
      bot,
      clientIp: clientIp(req),
      idempotencyKey: req.get(IDEMPOTENCY_KEY_HEADER),
    });
    privately(res);
    res.status(201).json(apiSuccess(confirmation));
  };

  return { join, leaveView, leave, offer, claim };
}

export type PublicWaitlistController = ReturnType<typeof createPublicWaitlistController>;

/** Owner `/event-types/:id/waitlist` (session + CSRF, owner role). */
export function createOwnerWaitlistController(
  waitlist: Pick<WaitlistService, 'list' | 'remove' | 'offerNow'>,
) {
  const list: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await waitlist.list(authOf(req).userId, idParam(req, 'id'))));
  };

  const remove: RequestHandler = async (req, res) => {
    await waitlist.remove(authOf(req).userId, idParam(req, 'id'), idParam(req, 'entryId'));
    res.status(204).end();
  };

  const offerNow: RequestHandler = async (req, res) => {
    await waitlist.offerNow(authOf(req).userId, idParam(req, 'id'), idParam(req, 'entryId'));
    res.status(202).json(apiSuccess({ queued: true }));
  };

  return { list, remove, offerNow };
}

export type OwnerWaitlistController = ReturnType<typeof createOwnerWaitlistController>;
