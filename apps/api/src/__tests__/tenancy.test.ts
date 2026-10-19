import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  buildPushSubscription,
  createAttendee,
  createBooking,
  createCalendar,
  createCalendarConnection,
  createCoHost,
  createEventType,
  createOwner,
  createPoll,
  createSchedule,
  createShareSnippet,
  createSingleUseLink,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { buildServices } from '../app-services';
import { listRouteHandlers } from '../lib/route-table';
import { apiRoutes } from '../routes';

import { authClient } from './auth-client';
import type { AuthClient } from './auth-client';
import { appWith, stubDeps, testEnv } from './helpers';
import { PUBLIC_ROUTES } from './public-routes';

/**
 * Multi-user (2026-10-16): no account may read or change another's data. Account A owns one of
 * everything; account B calls every owner route that takes an id, with A's real ids. Walks the
 * route table, so a new route with a path parameter is covered (or must be listed below).
 */
const env = testEnv();
const deps = stubDeps({ env });
const routes = listRouteHandlers(apiRoutes(deps, buildServices(deps)))
  .map((route) => ({ method: route.method.toLowerCase(), path: route.path }))
  .filter((route) => route.path.includes(':'))
  .filter((route) => !PUBLIC_ROUTES.has(`${route.method.toUpperCase()} ${route.path}`));

/** Keyed by the caller's own account (no foreign id possible), or operator-only (403 for both). */
const NOT_ID_SCOPED = [/^\/notification-templates\//, /^\/email\//];

/** Valid bodies, so a refusal comes from ownership, not validation. */
const BODIES: Record<string, object> = {
  'patch /event-types/:id': { title: 'Taken over' },
  'patch /event-types/:id/active': { active: false },
  'patch /schedules/:id': { name: 'Taken over' },
  'patch /global-rules/:id': { active: false },
  'patch /polls/:id': { title: 'Taken over' },
  'patch /bookings/:uid/notes': { ownerNotes: 'Taken over' },
  'post /bookings/:uid/cancel': { reason: 'Taken over' },
  'patch /integrations/calendars/:id': { checkConflicts: false },
  'patch /routing-forms/:id': { title: 'Taken over' },
  'put /routing-forms/:id/fields': { fields: [] },
  'post /routing-forms/:id/rules': {
    match: 'all',
    conditions: [{ fieldId: 'topic', operator: 'is_empty' }],
    target: { type: 'message', text: 'Taken over' },
  },
  'patch /routing-forms/:id/rules/:ruleId': { match: 'any' },
  'put /routing-forms/:id/rules/order': { ids: [] },
  'post /routing-forms/:id/test': { answers: {} },
};

let prisma: PrismaClient;
let redis: Redis;
const app = () => appWith({ env, prisma, redis });

interface Owned {
  ids: Record<string, string>;
  /** Strings that must never appear in B's responses. */
  secrets: string[];
}

async function seedAccountA(): Promise<Owned> {
  const { user, password } = await createOwner(prisma, { name: 'Alice Tenant' });
  const client = await authClient(app(), '198.51.100.201');
  await client.post('/api/v1/auth/login', { email: user.email, password });
  const ownerId = user.id;
  const eventType = await createEventType(prisma, ownerId, { title: 'Alice private event' });
  const schedule = await createSchedule(prisma, ownerId, { name: 'Alice schedule' });
  const override = await prisma.dateOverride.create({
    data: { scheduleId: schedule.id, date: new Date('2026-12-01'), unavailable: true },
  });
  const rule = await prisma.globalRule.create({
    data: {
      ownerId,
      type: 'MAX_MEETINGS_PER_DAY',
      config: { type: 'MAX_MEETINGS_PER_DAY', max: 4 },
    },
  });
  const link = await createSingleUseLink(prisma, { ownerId, eventTypeId: eventType.id });
  const poll = await createPoll(
    prisma,
    { ownerId, eventTypeId: eventType.id },
    {
      title: 'Alice poll',
      deadline: new Date(Date.now() + 86_400_000),
      optionStarts: [new Date(Date.now() + 3 * 86_400_000)],
    },
  );
  const snippet = await createShareSnippet(prisma, { ownerId, eventTypeId: eventType.id });
  const vacation = await prisma.vacationPeriod.create({
    data: { ownerId, startDate: new Date('2026-12-20'), endDate: new Date('2026-12-24') },
  });
  const booking = await createBooking(
    prisma,
    { hostId: ownerId, eventTypeId: eventType.id },
    { startUtc: new Date(Date.now() + 2 * 86_400_000), title: 'Alice booking' },
  );
  const attendee = await createAttendee(prisma, booking.id, { email: 'alice-guest@example.test' });
  const push = await prisma.pushSubscription.create({ data: buildPushSubscription(ownerId) });
  const connection = await createCalendarConnection(prisma, ownerId);
  const calendar = await createCalendar(prisma, connection);
  const session = await prisma.session.findFirstOrThrow({ where: { userId: ownerId } });
  const coHost = await createCoHost(prisma, ownerId);
  const routingForm = await prisma.routingForm.create({
    data: {
      ownerId,
      slug: 'alice-routing',
      title: 'Alice routing form',
      fields: [{ id: 'topic', label: 'Topic', type: 'SHORT_TEXT', required: false }],
      fallbackTarget: { type: 'message', text: 'Alice fallback' },
    },
  });
  const routingRule = await prisma.routingRule.create({
    data: {
      formId: routingForm.id,
      position: 0,
      conditions: [{ fieldId: 'topic', operator: 'is_empty', negate: false }],
      target: { type: 'message', text: 'Alice rule' },
    },
  });
  // Phase 13 M6: someone on A's event's waitlist.
  const waiting = await prisma.waitlistEntry.create({
    data: {
      eventTypeId: eventType.id,
      targetType: 'SLOT',
      slotStartUtc: new Date('2026-10-05T10:00:00Z'),
      targetKey: 'slot:2026-10-05T10:00:00Z',
      durationMin: 30,
      timeZone: 'UTC',
      email: 'alice-waiter@example.test',
      name: 'Alice waiter',
      position: 1,
      leaveTokenHash: 'alice-leave-hash',
    },
  });
  const invite = await prisma.teamInvite.create({
    data: {
      ownerId,
      email: 'alice-invitee@example.test',
      tokenHash: 'alice-invite-hash',
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  return {
    ids: {
      '/me/sessions/:id': session.id,
      '/event-types/:id': eventType.id,
      '/schedules/:id': schedule.id,
      ':overrideId': override.id,
      '/global-rules/:id': rule.id,
      '/links/:id': link.id,
      '/polls/:id': poll.id,
      '/share-snippets/:id': snippet.id,
      '/vacations/:id': vacation.id,
      '/push/subscriptions/:id': push.id,
      '/calendar/blocks/:externalEventId': 'alice-google-event',
      '/bookings/:uid': booking.uid,
      ':attendeeId': attendee.id,
      '/integrations/connections/:id': connection.id,
      '/integrations/calendars/:id': calendar.id,
      '/team/invites/:id': invite.id,
      '/team/members/:id': coHost.user.id,
      '/routing-forms/:id': routingForm.id,
      ':ruleId': routingRule.id,
      ':entryId': waiting.id,
    },
    secrets: [
      eventType.id,
      'Alice private event',
      'Alice schedule',
      'Alice poll',
      'Alice booking',
      booking.uid,
      'alice-guest@example.test',
      link.id,
      snippet.id,
      connection.id,
      'alice-invitee@example.test',
      'Alice routing form',
      'Alice fallback',
      coHost.user.email,
      'alice-waiter@example.test',
    ],
  };
}

/** `/bookings/:uid/attendees/:attendeeId/no-show` → A's ids in every parameter. */
function concrete(path: string, ids: Record<string, string>): string {
  let result = path;
  for (const [prefix, id] of Object.entries(ids)) {
    if (prefix.startsWith(':')) result = result.replace(prefix, id);
  }
  const base = Object.keys(ids)
    .filter((key) => key.startsWith('/'))
    .sort((a, b) => b.length - a.length)
    .find((key) => result.startsWith(key));
  if (base === undefined) throw new Error(`No id of account A for ${path}: add it to the seed`);
  const param = /:\w+/.exec(base)?.[0] ?? '';
  return `/api/v1${result.replace(param, ids[base] ?? '')}`;
}

async function signedInAsB(): Promise<AuthClient> {
  const { user, password } = await createOwner(prisma, { name: 'Bob Other' });
  const client = await authClient(app(), '198.51.100.202');
  await client.post('/api/v1/auth/login', { email: user.email, password });
  return client;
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

describe('tenancy: one account never reaches another', () => {
  const idRoutes = routes.filter((route) => !NOT_ID_SCOPED.some((skip) => skip.test(route.path)));

  it('covers every owner route that takes an id', () => {
    expect(idRoutes.length).toBeGreaterThan(35);
  });

  it("refuses B on every id route with A's real ids, and leaves A's data as it was", async () => {
    const a = await seedAccountA();
    const before = await snapshot();
    const b = await signedInAsB();

    for (const route of idRoutes) {
      const method = route.method as 'get' | 'post' | 'put' | 'patch' | 'delete';
      const url = concrete(route.path, a.ids);
      const res = await b[method](url, BODIES[`${route.method} ${route.path}`] ?? {});
      const leaked = a.secrets.filter((secret) => JSON.stringify(res.body ?? '').includes(secret));
      expect({ route: `${route.method} ${route.path}`, ok: res.ok, leaked }).toEqual({
        route: `${route.method} ${route.path}`,
        ok: false,
        leaked: [],
      });
    }

    expect(await snapshot()).toEqual(before);
  });

  it.each([
    '/api/v1/event-types',
    '/api/v1/schedules',
    '/api/v1/bookings?tab=upcoming',
    '/api/v1/bookings?tab=past',
    '/api/v1/links',
    '/api/v1/polls',
    '/api/v1/share-snippets',
    '/api/v1/vacations',
    '/api/v1/global-rules',
    '/api/v1/integrations',
    '/api/v1/me/sessions',
    '/api/v1/calendar/today',
    '/api/v1/team',
    '/api/v1/routing-forms',
  ])("never lists A's data to B: GET %s", async (path) => {
    const a = await seedAccountA();
    const b = await signedInAsB();

    const res = await b.get(path);

    const leaked = a.secrets.filter((secret) => JSON.stringify(res.body).includes(secret));
    expect({ status: res.status, leaked }).toEqual({ status: 200, leaked: [] });
  });
});

/** Everything B's calls could have changed. */
async function snapshot() {
  const [eventTypes, schedules, overrides, rules, links, polls, snippets, vacations] =
    await Promise.all([
      prisma.eventType.findMany({
        select: { id: true, title: true, active: true, deletedAt: true },
      }),
      prisma.schedule.findMany({ select: { id: true, name: true, isDefault: true } }),
      prisma.dateOverride.count(),
      prisma.globalRule.findMany({ select: { id: true, active: true } }),
      prisma.singleUseLink.findMany({ select: { id: true, revokedAt: true } }),
      prisma.poll.findMany({ select: { id: true, title: true, status: true } }),
      prisma.shareSnippet.findMany({ select: { id: true, revokedAt: true } }),
      prisma.vacationPeriod.count(),
    ]);
  const [
    bookings,
    attendees,
    pushes,
    connections,
    calendars,
    sessions,
    invites,
    routingForms,
    routingRules,
    coHosts,
    waitlist,
  ] = await Promise.all([
    prisma.booking.findMany({ select: { uid: true, status: true, ownerNotes: true } }),
    prisma.attendee.findMany({ select: { id: true, noShow: true } }),
    prisma.pushSubscription.count(),
    prisma.calendarConnection.count(),
    prisma.calendar.findMany({ select: { id: true, checkConflicts: true } }),
    prisma.session.findMany({
      where: { user: { name: 'Alice Tenant' } },
      select: { id: true, revokedAt: true },
    }),
    prisma.teamInvite.findMany({ select: { id: true, tokenHash: true, revokedAt: true } }),
    prisma.routingForm.findMany({ select: { id: true, title: true, active: true, fields: true } }),
    prisma.routingRule.findMany({ select: { id: true, position: true, match: true } }),
    prisma.user.findMany({
      where: { role: 'CO_HOST' },
      select: { id: true, deactivatedAt: true },
    }),
    prisma.waitlistEntry.findMany({ select: { id: true, status: true } }),
  ]);
  return {
    eventTypes,
    schedules,
    overrides,
    rules,
    links,
    polls,
    snippets,
    vacations,
    bookings,
    attendees,
    pushes,
    connections,
    calendars,
    sessions,
    invites,
    routingForms,
    routingRules,
    coHosts,
    waitlist,
  };
}
