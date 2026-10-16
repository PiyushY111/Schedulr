import type { Request, RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { ChangeEmailInput, ChangePasswordInput } from '@scheduler/shared';

import { UnauthorizedError } from '../../lib/errors';
import type { UserViews } from '../auth/auth.mapper';
import type { AuthContext } from '../sessions/auth-context';

import type { AccountService } from './account.service';

const authOf = (req: Request): AuthContext => {
  if (req.auth === undefined) throw new UnauthorizedError();
  return req.auth;
};

export function createAccountController(account: AccountService, views: UserViews) {
  const listSessions: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await account.listSessions(authOf(req))));
  };

  const revokeSession: RequestHandler = async (req, res) => {
    await account.revokeSession(authOf(req), String(req.params.id));
    res.status(204).end();
  };

  const revokeOthers: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await account.revokeOthers(authOf(req))));
  };

  const changePassword: RequestHandler = async (req, res) => {
    await account.changePassword(authOf(req), req.valid.body as ChangePasswordInput);
    res.status(204).end();
  };

  const requestEmailChange: RequestHandler = async (req, res) => {
    await account.requestEmailChange(authOf(req), req.valid.body as ChangeEmailInput);
    res.status(202).json(apiSuccess({ accepted: true }));
  };

  const confirmEmailChange: RequestHandler = async (req, res) => {
    const { token } = req.valid.body as { token: string };
    res.json(apiSuccess({ me: views.me(await account.confirmEmailChange(authOf(req), token)) }));
  };

  return {
    listSessions,
    revokeSession,
    revokeOthers,
    changePassword,
    requestEmailChange,
    confirmEmailChange,
  };
}
