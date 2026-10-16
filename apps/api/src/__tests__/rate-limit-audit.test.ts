import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../app';
import { buildServices } from '../app-services';
import type { AppServices } from '../app-services';
import { listRouteHandlers } from '../lib/route-table';
import { errorHandler } from '../middleware/error-handler';
import { isRateLimited } from '../middleware/rate-limit';
import type { PolicyLimiter } from '../middleware/rate-limit';
import { requestId } from '../middleware/request-id';
import { apiRoutes } from '../routes';

import { silentLogger, stubDeps } from './helpers';
import { PUBLIC_ROUTES } from './public-routes';

/**
 * Anonymous routes covered only by the coarse `global-ip` ceiling, each for a stated reason.
 * Every other anonymous route must carry its own policy (Phase 8 M1).
 */
const GLOBAL_ONLY = new Set([
  // Static build info.
  'GET /meta',
  // Hands out a CSRF token; no state is created.
  'GET /auth/csrf',
  // One boolean (does an owner exist).
  'GET /auth/setup-status',
  // Ends the caller's own session.
  'POST /auth/logout',
  // OAuth callbacks: a single-use state minted by an already-limited start route guards them.
  'GET /auth/google/callback',
  'GET /integrations/google/callback',
]);

const deps = stubDeps();
const routes = listRouteHandlers(apiRoutes(deps, buildServices(deps)));
const key = (route: { method: string; path: string }) => `${route.method} ${route.path}`;
const anonymous = routes.filter((route) => PUBLIC_ROUTES.has(key(route)));

/** A URL matching the Express 5 path (params get a value). */
const concrete = (path: string) =>
  `/api/v1${path.replaceAll(/[{}]/g, '').replaceAll(/:\w+/g, 'x').replaceAll(/\*\w+/g, 'x')}`;

const refusing = (limiter: PolicyLimiter): PolicyLimiter => ({
  policy: limiter.policy,
  consume: () => Promise.resolve({ allowed: false, limit: 1, remaining: 0, resetMs: 30_000 }),
});

/** The /api/v1 router with some services swapped (Redis/DB are stubs: nothing else is reached). */
function appWithServices(change: (services: AppServices) => AppServices) {
  const app = express();
  app.use(requestId());
  app.use('/api/v1', apiRoutes(deps, change(buildServices(deps))));
  app.use(errorHandler(silentLogger));
  return app;
}

describe('rate-limit audit (route table)', () => {
  it('sees every public route', () => {
    // A path may have several handlers (single-use links and snippets both take
    // `POST /public/bookings` and pass on other bodies); each is still audited below.
    expect([...new Set(anonymous.map(key))].sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('lists only real routes as global-only', () => {
    expect([...GLOBAL_ONLY].every((route) => PUBLIC_ROUTES.has(route))).toBe(true);
  });

  const needOwnLimit = anonymous.filter((route) => !GLOBAL_ONLY.has(key(route)));

  it.each(needOwnLimit.map((route) => [key(route), route] as const))(
    '%s has its own rate limit',
    (_name, route) => {
      expect(route.handlers.some(isRateLimited)).toBe(true);
    },
  );

  it.each([...PUBLIC_ROUTES])('%s is under the global per-IP ceiling', async (route) => {
    const [method = '', path = ''] = route.split(' ');
    const app = appWithServices((services) => ({
      ...services,
      rateLimits: { ...services.rateLimits, globalIp: refusing(services.rateLimits.globalIp) },
    }));

    const res = await request(app)[method.toLowerCase() as 'get'](concrete(path));

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('30');
  });
});

describe('when Redis is down (decision D5)', () => {
  // stubDeps' Redis is never "ready", so every limiter fails and the policy decides.
  const app = createApp(deps);

  it('refuses booking writes with 503', async () => {
    const res = await request(app)
      .post('/api/v1/public/bookings/ann/intro')
      .send({})
      .set('Content-Type', 'application/json');

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('lets public slot reads through', async () => {
    const res = await request(app).get('/api/v1/public/ann/intro/slots');

    expect([429, 503]).not.toContain(res.status);
  });
});
