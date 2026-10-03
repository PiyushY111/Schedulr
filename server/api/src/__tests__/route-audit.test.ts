import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { buildServices } from '../app-services';
import { listRoutes } from '../lib/route-table';
import { CSRF_HEADER } from '../middleware/csrf';
import { apiRoutes } from '../routes';

import { appWith, stubDeps } from './helpers';

/**
 * The only routes under /api/v1 an anonymous caller may reach. Exact "METHOD /path" entries:
 * a new public route must be added here deliberately; anything else must answer 401.
 */
const PUBLIC_ROUTES = new Set([
  'GET /meta',
  'GET /auth/csrf',
  'GET /auth/setup-status',
  'POST /auth/signup',
  'POST /auth/login',
  'POST /auth/logout',
  // Emailed-token flows: the token is the credential (M5).
  'POST /auth/verify-email',
  'POST /auth/password/forgot',
  'POST /auth/password/reset',
  // Google sign-in (M6): the single-use state + state cookie protect the callback.
  'GET /auth/google/start',
  'GET /auth/google/callback',
  // Public profile (M8): public fields only, via toPublicProfile.
  'GET /public/users/:username',
  // Public slots (Phase 4 M4): computed from public event settings, rate limited per IP.
  'GET /public/:username/:eventSlug/slots',
  // Public booking pages (Phase 6 M2): allow-listed fields only, rate limited per IP.
  'GET /public/:username',
  // Soft holds (Phase 6 M3): scoped to an anonymous booking session, rate limited per IP.
  'POST /public/holds',
  // Booking (Phase 6 M4): anyone may book; Idempotency-Key and a per-IP limit guard it.
  'POST /public/bookings/:username/:eventSlug',
  // The invitee's calendar file (M6): the ICS token in the query is the credential.
  'GET /public/bookings/:uid/ics',
  // The invitee's manage link (M7): the token in the path is the credential.
  'GET /public/manage/:token',
  'POST /public/manage/:token/reschedule',
  'POST /public/manage/:token/cancel',
  'DELETE /public/holds/:holdId',
  'GET /public/:username/:eventSlug',
  // Reminder unsubscribe (Phase 7 M6): the HMAC token is the credential; RFC 8058 one-click
  // POSTs come from mail providers without cookies, so no CSRF; rate limited per IP.
  'GET /email/unsubscribe/:token',
  'POST /email/unsubscribe/:token',
  // Google Calendar connect (Phase 5 M3): single-use state bound to the signed-in owner.
  'GET /integrations/google/callback',
]);

const deps = stubDeps();
const routes = listRoutes(apiRoutes(deps, buildServices(deps))).map(
  ({ method, path }) => `${method} ${path}`,
);

/** A URL that matches the Express 5 path: params and splats get a value, optional groups kept. */
const concrete = (path: string) =>
  `/api/v1${path.replaceAll(/[{}]/g, '').replaceAll(/:\w+/g, 'x').replaceAll(/\*\w+/g, 'x')}`;

describe('auth audit (route table)', () => {
  it('knows every public route it allows (no stale entries)', () => {
    expect(routes).toEqual(expect.arrayContaining([...PUBLIC_ROUTES]));
  });

  const guarded = routes.filter((route) => !PUBLIC_ROUTES.has(route));

  it('audits the signed-in auth routes too', () => {
    expect(guarded).toContain('GET /auth/me');
  });

  // Sends a valid anonymous CSRF token, so a 401 proves the auth guard (not the CSRF check) ran.
  it.each(guarded)('%s answers 401 anonymously', async (route) => {
    const [method = '', path = ''] = route.split(' ');
    const agent = request.agent(appWith());
    const { body } = await agent.get('/api/v1/auth/csrf');
    const token = String(body.data.token);

    const res = await agent[method.toLowerCase() as 'get'](concrete(path)).set(CSRF_HEADER, token);

    expect(res.status).toBe(401);
  });

  it('also guards paths no router claims', async () => {
    await request(appWith()).get('/api/v1/definitely-not-a-route').expect(401);
  });

  it('turns Express 5 path syntax into a matching URL', () => {
    expect(concrete('/users/:id{/:tab}/*rest')).toBe('/api/v1/users/x/x/x');
  });
});
