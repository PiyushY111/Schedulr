import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { LoginInput, ReauthInput, SignupInput } from '@scheduler/shared';

import { clearSessionCookie } from '../../lib/cookies';
import { UnauthorizedError } from '../../lib/errors';
import type { Csrf } from '../../middleware/csrf';

import { authRequestContext, respondSignedIn, respondSignInResult } from './auth-http';
import type { AuthCookieEnv } from './auth-http';
import type { UserViews } from './auth.mapper';
import type { AuthService, SignedIn } from './auth.service';

export interface AuthControllerDeps {
  auth: AuthService;
  csrf: Csrf;
  env: AuthCookieEnv;
  views: UserViews;
}

export function createAuthController({ auth, csrf, env, views }: AuthControllerDeps) {
  const requestContext = (req: Parameters<RequestHandler>[0]) => authRequestContext(req, env);
  const signIn = (res: Parameters<RequestHandler>[1], status: number, signedIn: SignedIn) => {
    respondSignedIn(res, { env, csrf, views }, status, signedIn);
  };

  const setupStatus: RequestHandler = async (_req, res) => {
    res.json(apiSuccess(await auth.setupStatus()));
  };

  const signup: RequestHandler = async (req, res) => {
    signIn(res, 201, await auth.signup(req.valid.body as SignupInput, requestContext(req)));
  };

  const login: RequestHandler = async (req, res) => {
    const result = await auth.login(req.valid.body as LoginInput, requestContext(req));
    respondSignInResult(res, { env, csrf, views }, 200, result);
  };

  const logout: RequestHandler = async (req, res) => {
    await auth.logout(req.auth);
    clearSessionCookie(res, env);
    csrf.issueToken(res, undefined);
    res.status(204).end();
  };

  const me: RequestHandler = async (req, res) => {
    if (req.auth === undefined) throw new UnauthorizedError();
    res.json(apiSuccess({ me: views.me(await auth.me(req.auth)) }));
  };

  /** Phase 8 M3: a fresh session (new cookie + CSRF token) after the password is re-checked. */
  const reauth: RequestHandler = async (req, res) => {
    if (req.auth === undefined) throw new UnauthorizedError();
    const { password } = req.valid.body as ReauthInput;
    signIn(res, 200, await auth.reauthenticate(req.auth, password, requestContext(req)));
  };

  return { setupStatus, signup, login, logout, me, reauth };
}
