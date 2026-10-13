import express from 'express';
import type { RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../../../__tests__/helpers';
import { errorHandler } from '../../../middleware/error-handler';
import type { PolicyLimiter } from '../../../middleware/rate-limit';
import { requestId } from '../../../middleware/request-id';
import { emailDomainsRoutes, mtaStsPolicyRoutes } from '../email-domains.routes';
import type { EmailDomainsService } from '../email-domains.service';

const ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const POLICY = 'version: STSv1\r\nmode: testing\r\nmx: mx.example.com\r\nmax_age: 604800\r\n';

const limiter = (allowed = true): PolicyLimiter => ({
  policy: { name: 'test', limit: 1, windowMs: 60_000, onRedisError: 'closed' },
  consume: () => Promise.resolve({ allowed, limit: 1, remaining: 0, resetMs: 60_000 }),
});

function setup({ recheckAllowed = true } = {}) {
  const cancelRotation = vi.fn(() => Promise.resolve());
  const service = {
    list: vi.fn(() => Promise.resolve([])),
    records: vi.fn(() => Promise.resolve([])),
    checks: vi.fn(() => Promise.resolve({ checkedAt: null, checks: [] })),
    recheck: vi.fn(() => Promise.resolve()),
    rotate: vi.fn(() => Promise.resolve({ selector: 's202610', record: {} })),
    cancelRotation,
    setMtaSts: vi.fn(() => Promise.resolve({ policyId: '20261013T120000' })),
    policyFor: vi.fn((host: string) =>
      Promise.resolve(host === 'mta-sts.example.com' ? POLICY : null),
    ),
  } as unknown as EmailDomainsService;
  const recentAuth = vi.fn<RequestHandler>((_req, _res, next) => {
    next();
  });
  const app = express();
  app.use(requestId());
  app.use(express.json());
  app.use(mtaStsPolicyRoutes(service, limiter()));
  app.use(
    '/email/domains',
    emailDomainsRoutes({
      domains: service,
      recheckLimiter: limiter(recheckAllowed),
      rotateLimiter: limiter(),
      recentAuth,
    }),
  );
  app.use(errorHandler(silentLogger));
  return { app, cancelRotation, recentAuth };
}

describe('email domain routes (Phase 10 M9)', () => {
  it('queues a re-check (202) and limits it', async () => {
    const ok = await request(setup().app).post(`/email/domains/${ID}/checks`);
    const limited = await request(setup({ recheckAllowed: false }).app).post(
      `/email/domains/${ID}/checks`,
    );

    expect(ok.status).toBe(202);
    expect(limited.status).toBe(429);
  });

  it('starts a rotation (201) behind the re-auth guard, and cancels it (204)', async () => {
    const { app, recentAuth, cancelRotation } = setup();

    const started = await request(app).post(`/email/domains/${ID}/dkim/rotate`);
    const cancelled = await request(app).post(`/email/domains/${ID}/dkim/rotate/cancel`);

    expect(started.status).toBe(201);
    expect(recentAuth).toHaveBeenCalledTimes(1);
    expect(cancelled.status).toBe(204);
    expect(cancelRotation).toHaveBeenCalledWith(ID);
  });

  it('validates the MTA-STS body', async () => {
    const { app } = setup();

    const bad = await request(app).post(`/email/domains/${ID}/mta-sts`).send({ mode: 'strict' });
    const good = await request(app)
      .post(`/email/domains/${ID}/mta-sts`)
      .send({ mode: 'testing', mx: ['mx.example.com'] });

    expect(bad.status).toBe(400);
    expect(good.status).toBe(200);
  });

  it('404s an id that is not a UUID', async () => {
    expect((await request(setup().app).get('/email/domains/nope/records')).status).toBe(404);
  });
});

describe('GET /.well-known/mta-sts.txt', () => {
  it('serves the policy as text/plain for mta-sts.<domain>', async () => {
    const res = await request(setup().app)
      .get('/.well-known/mta-sts.txt')
      .set('Host', 'mta-sts.example.com');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    expect(res.text).toBe(POLICY);
  });

  it('404s any other host', async () => {
    const res = await request(setup().app)
      .get('/.well-known/mta-sts.txt')
      .set('Host', 'example.com');

    expect(res.status).toBe(404);
  });
});
