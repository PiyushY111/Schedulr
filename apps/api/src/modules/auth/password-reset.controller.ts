import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { ResetPasswordInput } from '@scheduler/shared';

import type { BackgroundTasks } from '../../lib/background';
import type { Csrf } from '../../middleware/csrf';

import { authRequestContext, respondSignInResult } from './auth-http';
import type { AuthCookieEnv } from './auth-http';
import type { UserViews } from './auth.mapper';
import type { PasswordResetService } from './password-reset.service';

export interface PasswordResetControllerDeps {
  service: PasswordResetService;
  background: BackgroundTasks;
  csrf: Csrf;
  env: AuthCookieEnv;
  views: UserViews;
}

export function createPasswordResetController({
  service,
  background,
  csrf,
  env,
  views,
}: PasswordResetControllerDeps) {
  /** Always 202, same body, before any lookup: no account enumeration by content or timing. */
  const forgot: RequestHandler = (req, res) => {
    const { email } = req.valid.body as { email: string };
    background.run('password-reset-request', () => service.requestReset(email));
    res.status(202).json(apiSuccess({ accepted: true }));
  };

  const reset: RequestHandler = async (req, res) => {
    const result = await service.reset(
      req.valid.body as ResetPasswordInput,
      authRequestContext(req, env),
    );
    respondSignInResult(res, { env, csrf, views }, 200, result);
  };

  return { forgot, reset };
}
