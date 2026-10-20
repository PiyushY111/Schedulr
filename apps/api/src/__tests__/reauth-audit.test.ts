import { describe, expect, it } from 'vitest';

import { buildServices } from '../app-services';
import { listRouteHandlers } from '../lib/route-table';
import { isRecentAuthRequired } from '../middleware/require-recent-auth';
import { apiRoutes } from '../routes';

import { stubDeps } from './helpers';

/**
 * Phase 8 M3: changes a stolen or left-open session must not be able to make without the owner
 * proving identity again. Exact "METHOD /path" under /api/v1; add new sensitive routes here.
 */
const SENSITIVE_ROUTES = [
  'POST /me/email',
  'POST /me/password',
  'POST /me/sessions/revoke-others',
  'DELETE /me/sessions/:id',
  // Unlinking Google sign-in (linking is checked in the start route: it is a navigation).
  'DELETE /auth/google/',
  // F01: turning 2FA on needs a recent sign-in; with it on, these need a fresh code (step-up).
  'POST /auth/2fa/setup',
  'POST /auth/2fa/enable',
  'POST /auth/2fa/recovery-codes',
  'DELETE /auth/2fa/',
  'POST /integrations/google/connect',
  'DELETE /integrations/connections/:id',
  'PUT /integrations/destination',
  // Phase 10 M6: lifting a suppression lets mail reach someone who bounced or complained.
  'DELETE /email/suppressions/:id',
  // Phase 10 M9: a new DKIM signing key.
  'POST /email/domains/:id/dkim/rotate',
];

const deps = stubDeps();
const routes = listRouteHandlers(apiRoutes(deps, buildServices(deps)));
const byKey = new Map(routes.map((route) => [`${route.method} ${route.path}`, route]));

describe('re-auth audit (route table)', () => {
  it.each(SENSITIVE_ROUTES)('%s demands a recent sign-in', (key) => {
    const route = byKey.get(key);

    expect(route, `${key} is not a route`).toBeDefined();
    expect(route?.handlers.some(isRecentAuthRequired)).toBe(true);
  });

  it('does not guard the re-auth route itself (it is how the owner gets fresh)', () => {
    expect(byKey.get('POST /auth/reauth')?.handlers.some(isRecentAuthRequired)).toBe(false);
  });
});
