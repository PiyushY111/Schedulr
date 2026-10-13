import { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';

import { apiSuccess, feedbackSubmitSchema } from '@scheduler/shared';
import type { FeedbackSubmit } from '@scheduler/shared';

import { validate } from '../../middleware/validate';
import { manageLimits } from '../bookings/manage.routes';
import type { ManageLimiters } from '../bookings/manage.routes';

import type { FeedbackService } from './feedback.service';

const pathToken = (req: Request) => (typeof req.params.token === 'string' ? req.params.token : '');

/** The token is in the path: no Referer, no caching, no indexing. */
const privately = (res: Response) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
};

/** Anonymous `/public/feedback/:token` (Phase 10 M3), limited per token and per IP. */
export function feedbackRoutes(feedback: FeedbackService, limiters: ManageLimiters): Router {
  const view: RequestHandler = async (req, res) => {
    const page = await feedback.view(pathToken(req));
    privately(res);
    res.json(apiSuccess(page));
  };
  const submit: RequestHandler = async (req, res) => {
    await feedback.submit(pathToken(req), req.valid.body as FeedbackSubmit);
    privately(res);
    res.status(201).json(apiSuccess({ received: true }));
  };

  const router = Router();
  router.get('/feedback/:token', ...manageLimits(limiters, pathToken, { read: true }), view);
  router.post(
    '/feedback/:token',
    ...manageLimits(limiters, pathToken),
    validate({ body: feedbackSubmitSchema }),
    submit,
  );
  return router;
}
