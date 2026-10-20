import type { Request, RequestHandler } from 'express';

import { apiSuccess, ErrorCode } from '@scheduler/shared';
import type { TwoFactorCodeInput, TwoFactorVerifyInput } from '@scheduler/shared';

import { setSessionCookie } from '../../../lib/cookies';
import { AppError, UnauthorizedError } from '../../../lib/errors';
import type { Csrf } from '../../../middleware/csrf';
import type { AuthContext } from '../../sessions/auth-context';
import { authRequestContext, respondSignedIn } from '../auth-http';
import type { AuthCookieEnv } from '../auth-http';
import type { UserViews } from '../auth.mapper';

import { clearChallengeCookie, readChallengeCookie } from './challenge-cookie';
import type { TwoFactorService } from './two-factor.service';

export interface TwoFactorControllerDeps {
  twoFactor: TwoFactorService;
  csrf: Csrf;
  env: AuthCookieEnv;
  views: UserViews;
}

const authOf = (req: Request): AuthContext => {
  if (req.auth === undefined) throw new UnauthorizedError();
  return req.auth;
};

/** F01 `/api/v1/auth/2fa/*`: thin; the service decides. */
export function createTwoFactorController({
  twoFactor,
  csrf,
  env,
  views,
}: TwoFactorControllerDeps) {
  const deps = { env, csrf, views };
  const requestContext = (req: Request) => authRequestContext(req, env);

  const status: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await twoFactor.status(authOf(req))));
  };

  const setup: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await twoFactor.beginSetup(authOf(req))));
  };

  /** A new session (other devices are signed out) and the recovery codes, shown this once. */
  const enable: RequestHandler = async (req, res) => {
    const { code } = req.valid.body as TwoFactorCodeInput;
    const { user, session, recoveryCodes } = await twoFactor.enable(
      authOf(req),
      code,
      requestContext(req),
    );
    setSessionCookie(res, env, session.token);
    csrf.issueToken(res, session.auth.sessionId);
    res.json(apiSuccess({ me: views.me(user), recoveryCodes }));
  };

  /** The code step of a sign-in. A dead challenge also clears its cookie: back to the login. */
  const verify: RequestHandler = async (req, res) => {
    try {
      const signedIn = await twoFactor.verifyChallenge(
        readChallengeCookie(req, env),
        req.valid.body as TwoFactorVerifyInput,
        requestContext(req),
      );
      clearChallengeCookie(res, env);
      respondSignedIn(res, deps, 200, signedIn);
    } catch (error) {
      if (error instanceof AppError && error.code === ErrorCode.TWO_FACTOR_CHALLENGE_EXPIRED) {
        clearChallengeCookie(res, env);
      }
      throw error;
    }
  };

  const stepUp: RequestHandler = async (req, res) => {
    const { code } = req.valid.body as TwoFactorCodeInput;
    respondSignedIn(res, deps, 200, await twoFactor.stepUp(authOf(req), code, requestContext(req)));
  };

  const regenerate: RequestHandler = async (req, res) => {
    res.json(apiSuccess({ recoveryCodes: await twoFactor.regenerateRecoveryCodes(authOf(req)) }));
  };

  const disable: RequestHandler = async (req, res) => {
    respondSignedIn(res, deps, 200, await twoFactor.disable(authOf(req), requestContext(req)));
  };

  return { status, setup, enable, verify, stepUp, regenerate, disable };
}

export type TwoFactorController = ReturnType<typeof createTwoFactorController>;
