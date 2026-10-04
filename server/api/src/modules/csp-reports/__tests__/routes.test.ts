import express from 'express';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../../../__tests__/helpers';
import { errorHandler } from '../../../middleware/error-handler';
import type { PolicyLimiter } from '../../../middleware/rate-limit';
import { requestId } from '../../../middleware/request-id';
import { cspReportRoutes } from '../routes';

const allowAll: PolicyLimiter = {
  policy: { name: 'csp-reports-ip', limit: 30, windowMs: 60_000, onRedisError: 'open' },
  consume: () => Promise.resolve({ allowed: true, limit: 30, remaining: 29, resetMs: 60_000 }),
};

function app(record = vi.fn(), limiter = allowAll): Express {
  const server = express();
  server.use(requestId());
  // The real app parses application/json globally; report bodies must not depend on it.
  server.use(express.json({ limit: '100kb' }));
  server.use(cspReportRoutes({ record }, limiter));
  server.use(errorHandler(silentLogger));
  return server;
}

const report = JSON.stringify({ 'csp-report': { 'blocked-uri': 'inline' } });

describe('POST /csp-reports', () => {
  it('accepts application/csp-report with 204 and records the parsed body', async () => {
    const record = vi.fn();

    const res = await request(app(record))
      .post('/csp-reports')
      .set('Content-Type', 'application/csp-report')
      .send(report);

    expect(res.status).toBe(204);
    expect(record).toHaveBeenCalledWith({ 'csp-report': { 'blocked-uri': 'inline' } });
  });

  it('accepts application/reports+json batches', async () => {
    const record = vi.fn();

    await request(app(record))
      .post('/csp-reports')
      .set('Content-Type', 'application/reports+json')
      .send(JSON.stringify([{ type: 'csp-violation', body: {} }]))
      .expect(204);

    expect(record).toHaveBeenCalledWith([{ type: 'csp-violation', body: {} }]);
  });

  it('refuses bodies over 10 KB with 413', async () => {
    const big = JSON.stringify({ 'csp-report': { 'blocked-uri': 'x'.repeat(11 * 1024) } });

    const res = await request(app())
      .post('/csp-reports')
      .set('Content-Type', 'application/csp-report')
      .send(big);

    expect(res.status).toBe(413);
  });

  it('refuses other content types with 415', async () => {
    const res = await request(app()).post('/csp-reports').send({ 'csp-report': {} });

    expect(res.status).toBe(415);
  });

  it('answers 204 even when the body is not a report (browsers ignore the answer)', async () => {
    await request(app())
      .post('/csp-reports')
      .set('Content-Type', 'application/csp-report')
      .send('"hello"')
      .expect(204);
  });

  it('is rate limited', async () => {
    const refusing: PolicyLimiter = {
      ...allowAll,
      consume: () => Promise.resolve({ allowed: false, limit: 30, remaining: 0, resetMs: 5_000 }),
    };

    const res = await request(app(vi.fn(), refusing))
      .post('/csp-reports')
      .set('Content-Type', 'application/csp-report')
      .send(report);

    expect(res.status).toBe(429);
  });
});
