import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';

import { UnauthorizedError } from '../../lib/errors';

import type { UserViews } from './auth.mapper';
import type { EmailVerificationService } from './email-verification.service';

export function createEmailVerificationController(
  service: EmailVerificationService,
  views: UserViews,
) {
  const verify: RequestHandler = async (req, res) => {
    const { token } = req.valid.body as { token: string };
    res.json(apiSuccess({ me: views.me(await service.verify(token)) }));
  };

  const resend: RequestHandler = async (req, res) => {
    if (req.auth === undefined) throw new UnauthorizedError();
    await service.resend(req.auth);
    res.status(202).json(apiSuccess({ accepted: true }));
  };

  return { verify, resend };
}
