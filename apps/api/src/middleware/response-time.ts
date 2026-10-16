import type { RequestHandler } from 'express';

const NS_PER_MS = 1_000_000n;

/**
 * `X-Response-Time: 12.3ms` on every response (development and staging), for the Phase 4
 * "cached slots under 30 ms" check. pino-http already logs `responseTime` in every environment.
 */
export function responseTime(): RequestHandler {
  return (_req, res, next) => {
    const started = process.hrtime.bigint();
    const writeHead = res.writeHead.bind(res);
    res.writeHead = ((...args: Parameters<typeof res.writeHead>) => {
      const elapsedUs = (process.hrtime.bigint() - started) / (NS_PER_MS / 1000n);
      if (!res.headersSent)
        res.setHeader('X-Response-Time', `${(Number(elapsedUs) / 1000).toFixed(1)}ms`);
      return writeHead(...args);
    }) as typeof res.writeHead;
    next();
  };
}
