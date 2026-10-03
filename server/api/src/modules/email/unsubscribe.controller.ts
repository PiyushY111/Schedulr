import type { RequestHandler, Response } from 'express';

import { apiSuccess } from '@scheduler/shared';

import type { UnsubscribeService } from './unsubscribe.service';

const tokenOf = (value: unknown) => (typeof value === 'string' ? value : '');

/** The token is in the path: keep it out of Referer headers and caches. */
const privately = (res: Response) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
};

export function createUnsubscribeController(service: UnsubscribeService) {
  const view: RequestHandler = (req, res) => {
    const result = service.view(tokenOf(req.params.token));
    privately(res);
    res.json(apiSuccess(result));
  };

  /** RFC 8058 one-click: the body (`List-Unsubscribe=One-Click`) needs no parsing; 200, no redirect. */
  const unsubscribe: RequestHandler = async (req, res) => {
    const result = await service.unsubscribe(tokenOf(req.params.token));
    privately(res);
    res.json(apiSuccess({ ...result, unsubscribed: true }));
  };

  return { view, unsubscribe };
}

export type UnsubscribeController = ReturnType<typeof createUnsubscribeController>;
