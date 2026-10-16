import type { Request, RequestHandler, Response } from 'express';

import { apiSuccess, voteCreateSchema } from '@scheduler/shared';
import type {
  PollCreate,
  PollFinalize,
  PollsQuery,
  PollUpdate,
  VoteUpdate,
} from '@scheduler/shared';

import { ValidationError } from '../../lib/errors';
import { clientIp } from '../../lib/ip';
import { authOf, idParam } from '../../lib/request';
import { validationDetails } from '../../middleware/validate';
import type { SlotsQuery } from '../availability/schemas';

import type { PollService } from './service';

/** The picker asks with a duration; 30 minutes when it does not. */
const DEFAULT_DURATION_MIN = 30;

const param = (req: Request, name: string) => {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
};

/** Poll pages carry secrets in the URL: never cached, never indexed, never in a Referer. */
function privately(res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
}

/** Owner `/polls` (session + CSRF). */
export function createPollsController(polls: PollService) {
  const list: RequestHandler = async (req, res) => {
    const { status } = req.valid.query as PollsQuery;
    res.json(apiSuccess(await polls.list(authOf(req).userId, status)));
  };

  const create: RequestHandler = async (req, res) => {
    const created = await polls.create(authOf(req).userId, req.valid.body as PollCreate);
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(apiSuccess(created));
  };

  const detail: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await polls.detail(authOf(req).userId, idParam(req, 'id'))));
  };

  const update: RequestHandler = async (req, res) => {
    const patch = req.valid.body as PollUpdate;
    res.json(apiSuccess(await polls.update(authOf(req).userId, idParam(req, 'id'), patch)));
  };

  const cancel: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await polls.cancel(authOf(req).userId, idParam(req, 'id'))));
  };

  const url: RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(apiSuccess(await polls.url(authOf(req).userId, idParam(req, 'id'))));
  };

  const freeSlots: RequestHandler = async (req, res) => {
    const query = req.valid.query as SlotsQuery;
    const result = await polls.freeSlots(authOf(req).userId, {
      ...query,
      duration: query.duration ?? DEFAULT_DURATION_MIN,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json(apiSuccess(result));
  };

  /** M5: each option re-checked now ("Still free" / "Now busy"). */
  const availability: RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(apiSuccess(await polls.availability(authOf(req).userId, idParam(req, 'id'))));
  };

  /** M5: the chosen option becomes a booking. */
  const finalize: RequestHandler = async (req, res) => {
    const result = await polls.finalize(
      authOf(req).userId,
      idParam(req, 'id'),
      req.valid.body as PollFinalize,
    );
    res.status(201).json(apiSuccess(result));
  };

  return { list, create, detail, update, cancel, url, freeSlots, availability, finalize };
}

export type PollsController = ReturnType<typeof createPollsController>;

/** Splits the bot-protection fields (Phase 8 M2) from the vote itself. */
function splitBot(body: unknown): { vote: unknown; bot: unknown } {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { vote: body, bot: undefined };
  const { bot, ...vote } = body as Record<string, unknown>;
  return { vote, bot };
}

/** Anonymous `/public/polls/:token…`: the poll token (and an edit token) are the credentials. */
export function createPublicPollsController(polls: PollService) {
  const view: RequestHandler = async (req, res) => {
    const result = await polls.view(param(req, 'token'));
    privately(res);
    res.json(apiSuccess(result));
  };

  const vote: RequestHandler = async (req, res) => {
    const { vote: body, bot } = splitBot(req.body);
    const parsed = voteCreateSchema.safeParse(body);
    if (!parsed.success)
      throw new ValidationError('Invalid request', {
        details: { body: validationDetails(parsed.error) },
      });
    const result = await polls.vote(param(req, 'token'), parsed.data, { bot, ip: clientIp(req) });
    privately(res);
    res.status(201).json(apiSuccess(result));
  };

  const ownVote: RequestHandler = async (req, res) => {
    const result = await polls.ownVote(param(req, 'token'), param(req, 'editToken'));
    privately(res);
    res.json(apiSuccess(result));
  };

  const updateVote: RequestHandler = async (req, res) => {
    const result = await polls.updateVote(
      param(req, 'token'),
      param(req, 'editToken'),
      req.valid.body as VoteUpdate,
    );
    privately(res);
    res.json(apiSuccess(result));
  };

  return { view, vote, ownVote, updateVote };
}

export type PublicPollsController = ReturnType<typeof createPublicPollsController>;
