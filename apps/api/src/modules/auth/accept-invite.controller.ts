import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { InviteAcceptInput } from '@scheduler/shared';

import type { Csrf } from '../../middleware/csrf';

import type { AcceptInviteService } from './accept-invite.service';
import { authRequestContext, respondSignedIn } from './auth-http';
import type { AuthCookieEnv } from './auth-http';
import type { UserViews } from './auth.mapper';

export interface AcceptInviteControllerDeps {
  service: AcceptInviteService;
  csrf: Csrf;
  env: AuthCookieEnv;
  views: UserViews;
}

const tokenOf = (req: Parameters<RequestHandler>[0]) => {
  const { token } = req.params;
  return typeof token === 'string' ? token : '';
};

export function createAcceptInviteController({
  service,
  csrf,
  env,
  views,
}: AcceptInviteControllerDeps) {
  const preview: RequestHandler = async (req, res) => {
    res.json(apiSuccess({ invite: await service.preview(tokenOf(req)) }));
  };

  const accept: RequestHandler = async (req, res) => {
    const signedIn = await service.accept(tokenOf(req), req.valid.body as InviteAcceptInput, {
      ...authRequestContext(req, env),
      signedIn: req.auth !== undefined,
    });
    respondSignedIn(res, { env, csrf, views }, 201, signedIn);
  };

  return { preview, accept };
}

export type AcceptInviteController = ReturnType<typeof createAcceptInviteController>;
