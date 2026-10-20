import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  createCalendar,
  createCalendarConnection,
  createCoHost,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { buildServices } from '../app-services';
import { listRoutes } from '../lib/route-table';
import { apiRoutes } from '../routes';

import { authClient } from './auth-client';
import type { AuthClient } from './auth-client';
import { appWith, stubDeps, testEnv } from './helpers';
import { PUBLIC_ROUTES } from './public-routes';

/**
 * Phase 13 M0 route authorization matrix. Every signed-in route is either listed here (a co-host
 * may use it for their own account, calendars and availability) or answers 403 to a co-host.
 * Walks the real route table: a new route is owner-only until it is classified here.
 */
const CO_HOST_ROUTES = new Set([
  // Their own account and sign-in methods.
  'GET /auth/me',
  'POST /auth/reauth',
  'POST /auth/verify-email/resend',
  'DELETE /auth/google/',
  // F01: co-hosts turn on and use their own two-factor sign-in.
  'GET /auth/2fa/',
  'POST /auth/2fa/setup',
  'POST /auth/2fa/enable',
  'POST /auth/2fa/step-up',
  'POST /auth/2fa/recovery-codes',
  'DELETE /auth/2fa/',
  'PUT /me/avatar/',
  'DELETE /me/avatar/',
  'GET /me/sessions',
  'POST /me/sessions/revoke-others',
  'DELETE /me/sessions/:id',
  'POST /me/password',
  'POST /me/email',
  'POST /me/email/confirm',
  'POST /me/delete-account',
  'PATCH /me/profile',
  'PATCH /me/preferences',
  'GET /users/username-availability',
  // Their own schedules, date overrides and time off.
  'GET /schedules/',
  'POST /schedules/',
  'GET /schedules/:id',
  'PATCH /schedules/:id',
  'PUT /schedules/:id/rules',
  'POST /schedules/:id/default',
  'DELETE /schedules/:id',
  'GET /schedules/:id/overrides',
  'POST /schedules/:id/overrides/bulk',
  'POST /schedules/:id/overrides/delete',
  'DELETE /schedules/:id/overrides/:overrideId',
  'GET /holidays/countries',
  'GET /holidays/country',
  'GET /holidays/preview',
  'POST /holidays/import',
  'DELETE /holidays/',
  'GET /vacations/',
  'POST /vacations/',
  'DELETE /vacations/:id',
  // Their own calendar connections (the Phase 5 OAuth flow is per user) and calendar view.
  'GET /integrations/',
  'POST /integrations/google/connect',
  'DELETE /integrations/connections/:id',
  'PATCH /integrations/calendars/:id',
  'PUT /integrations/destination',
  'PATCH /integrations/settings',
  'POST /integrations/refresh',
  'GET /calendar/',
  'GET /calendar/today',
  'POST /calendar/blocks',
  'DELETE /calendar/blocks/:externalEventId',
  'POST /calendar/quick/pause',
  'DELETE /calendar/quick/pause',
  'POST /calendar/quick/block-tomorrow',
  'POST /calendar/quick/block-rest-of-today',
  // Notifications.
  'GET /notification-preferences/',
  'PUT /notification-preferences/',
  'GET /push/public-key',
  'GET /push/subscriptions',
  'POST /push/subscriptions',
  'DELETE /push/subscriptions',
  'DELETE /push/subscriptions/:id',
  'POST /push/test',
  // The bookings they host (read only; M1 adds BookingHost).
  'GET /bookings/',
  'GET /bookings/:uid',
]);

const UUID = '7d1c2b3a-0000-4000-8000-000000000001';
const env = testEnv();
const deps = stubDeps({ env });
const guarded = listRoutes(apiRoutes(deps, buildServices(deps)))
  .map(({ method, path }) => `${method} ${path}`)
  .filter((route) => !PUBLIC_ROUTES.has(route));
const ownerOnly = guarded.filter((route) => !CO_HOST_ROUTES.has(route));

const concrete = (path: string) =>
  `/api/v1${path.replaceAll(/[{}]/g, '').replaceAll(/:\w+/g, UUID).replaceAll(/\*\w+/g, 'x')}`;

let prisma: PrismaClient;
let redis: Redis;
let ipCounter = 0;
const app = () => appWith({ env, prisma, redis });

async function signIn(email: string, password: string): Promise<AuthClient> {
  const client = await authClient(app(), `198.51.100.${String((ipCounter++ % 200) + 1)}`);
  expect((await client.post('/api/v1/auth/login', { email, password })).status).toBe(200);
  return client;
}

async function call(client: AuthClient, route: string) {
  const [method = '', path = ''] = route.split(' ');
  return client[method.toLowerCase() as 'get'](concrete(path));
}

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
});

describe('co-host route matrix', () => {
  it('lists only real signed-in routes as co-host routes (no stale entries)', () => {
    expect(guarded).toEqual(expect.arrayContaining([...CO_HOST_ROUTES]));
  });

  it('finds the owner-only routes to check', () => {
    expect(ownerOnly.length).toBeGreaterThan(40);
    expect(ownerOnly).toEqual(
      expect.arrayContaining([
        'POST /event-types/',
        'GET /team/',
        'POST /team/invites',
        'GET /bookings/export.csv',
        'POST /bookings/:uid/cancel',
        'GET /email/messages',
      ]),
    );
  });

  it('answers 403 to a co-host on every owner-only route', async () => {
    const { user: owner } = await createOwner(prisma);
    const { user, password } = await createCoHost(prisma, owner.id);
    const coHost = await signIn(user.email, password);

    for (const route of ownerOnly) {
      const res = await call(coHost, route);
      expect([route, res.status]).toEqual([route, 403]);
    }
  });

  it('lets a co-host through the guard on their own routes', async () => {
    const { user: owner } = await createOwner(prisma);
    const { user, password } = await createCoHost(prisma, owner.id);
    const coHost = await signIn(user.email, password);

    for (const route of [...CO_HOST_ROUTES].filter((r) => !r.includes('delete-account'))) {
      const res = await call(coHost, route);
      expect([route, res.status]).not.toEqual([route, 403]);
    }
  });

  it('still lets the owner use owner-only routes', async () => {
    const { user, password } = await createOwner(prisma);
    const owner = await signIn(user.email, password);

    expect((await owner.get('/api/v1/team')).status).toBe(200);
    expect((await owner.get('/api/v1/event-types')).status).toBe(200);
  });
});

describe('co-host data isolation (IDOR)', () => {
  it("cannot read or change another co-host's schedule or calendars (404)", async () => {
    const { user: owner } = await createOwner(prisma);
    const a = await createCoHost(prisma, owner.id);
    const b = await createCoHost(prisma, owner.id);
    const schedule = await createSchedule(prisma, b.user.id, { name: 'B schedule' });
    const connection = await createCalendarConnection(prisma, b.user.id);
    const calendar = await createCalendar(prisma, connection);
    const coHostA = await signIn(a.user.email, a.password);

    expect((await coHostA.get(`/api/v1/schedules/${schedule.id}`)).status).toBe(404);
    expect(
      (await coHostA.patch(`/api/v1/schedules/${schedule.id}`, { name: 'Taken over' })).status,
    ).toBe(404);
    expect(
      (
        await coHostA.get(
          `/api/v1/schedules/${schedule.id}/overrides?from=2026-12-01&to=2026-12-31`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await coHostA.patch(`/api/v1/integrations/calendars/${calendar.id}`, {
          checkConflicts: false,
        })
      ).status,
    ).toBe(404);
    expect((await coHostA.delete(`/api/v1/integrations/connections/${connection.id}`)).status).toBe(
      404,
    );
    const list = await coHostA.get('/api/v1/integrations');
    expect(JSON.stringify(list.body)).not.toContain(calendar.id);
  });

  it("cannot read the owner's schedule either (404)", async () => {
    const { user: owner } = await createOwner(prisma);
    const schedule = await createSchedule(prisma, owner.id, { name: 'Owner schedule' });
    const { user, password } = await createCoHost(prisma, owner.id);
    const coHost = await signIn(user.email, password);

    expect((await coHost.get(`/api/v1/schedules/${schedule.id}`)).status).toBe(404);
    const mine = await coHost.get('/api/v1/schedules');
    expect(JSON.stringify(mine.body)).not.toContain(schedule.id);
  });
});
