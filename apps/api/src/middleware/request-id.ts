import { randomUUID } from 'node:crypto';

import type { RequestHandler } from 'express';

const HEADER = 'x-request-id';
const VALID_ID = /^[\w-]{1,64}$/;

/** Trusts an inbound X-Request-Id only if it is short and safe to log; otherwise generates one. */
export function requestId(): RequestHandler {
  return (req, res, next) => {
    const inbound = req.get(HEADER);
    req.requestId = inbound !== undefined && VALID_ID.test(inbound) ? inbound : randomUUID();
    res.setHeader(HEADER, req.requestId);
    next();
  };
}
