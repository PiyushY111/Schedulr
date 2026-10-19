import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { TeamInviteCreateInput } from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';

import type { TeamService } from './team.service';

export function createTeamController(team: TeamService) {
  const overview: RequestHandler = async (req, res) => {
    res.json(apiSuccess({ team: await team.overview(authOf(req)) }));
  };

  const invite: RequestHandler = async (req, res) => {
    const body = req.valid.body as TeamInviteCreateInput;
    res.status(201).json(apiSuccess({ invite: await team.invite(authOf(req), body) }));
  };

  const resend: RequestHandler = async (req, res) => {
    res.json(apiSuccess({ invite: await team.resend(authOf(req), idParam(req)) }));
  };

  const revoke: RequestHandler = async (req, res) => {
    await team.revoke(authOf(req), idParam(req));
    res.status(204).end();
  };

  const removeMember: RequestHandler = async (req, res) => {
    await team.removeMember(authOf(req), idParam(req));
    res.status(204).end();
  };

  return { overview, invite, resend, revoke, removeMember };
}

export type TeamController = ReturnType<typeof createTeamController>;
