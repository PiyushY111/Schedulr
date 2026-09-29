import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';

import { UnauthorizedError } from '../../lib/errors';

import { toMe } from './auth.mapper';
import type { EmailVerificationService } from './email-verification.service';

export function createEmailVerificationController(service: EmailVerificationService) {
  const verify: RequestHandler = async (req, res) => {
    const { token } = req.valid.body as { token: string };
    res.json(apiSuccess({ me: toMe(await service.verify(token)) }));
  };

  const resend: RequestHandler = async (req, res) => {
    if (req.auth === undefined) throw new UnauthorizedError();
    await service.resend(req.auth);
    res.status(202).json(apiSuccess({ accepted: true }));
  };

  return { verify, resend };
}
