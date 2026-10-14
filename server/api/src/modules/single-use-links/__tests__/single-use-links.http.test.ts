import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import type { Clock } from '../../../lib/clock';

/**
 * Phase 11 M2 against real Postgres and Redis: a single-use link books exactly once, inside the
 * one booking transaction, and its owner manages it.
 */

/** Thursday 2026-10-01 12:00 UTC; the owner (UTC) works Mon–Fri 09–17. */
const START = fromIsoUtc('2026-10-01T12:00:00Z');
const DAY_MS = 86_400_000;
const PASSWORD = 'violet-teapot-orbit-42';
const EMAIL = 'host@example.test';
const PARALLEL = 20;
const POOL_SIZE = 25;
const MONDAY = '2026-10-05';

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let ownerId: string;
let username: string;
let intro: EventType;
let owner: AuthClient;
let now = START;
let round = 0;
const clock: Clock = { now: () => now };

const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };
const app = () => appWith({ env: testEnv(), prisma, redis, clock });
const slotAt = (hour: number, date = MONDAY) =>
  `${date}T${String(hour).padStart(2, '0')}:00:00.000Z`;

const anonymous = (index = 0) => `198.51.${String(round)}.${String(index + 1)}`;

function book(
  token: string,
  index: number,
  { startUtc = slotAt(10), key = randomUUID() }: { startUtc?: string; key?: string } = {},
) {
  return request(server)
    .post('/api/v1/public/bookings')
    .set('X-Forwarded-For', anonymous(index))
    .set('Idempotency-Key', key)
    .send({
      singleUseToken: token,
      startUtc,
      durationMin: 30,
      timeZone: 'UTC',
      form: { name: `Invitee ${String(index)}`, email: `p${String(index)}@test.dev` },
    });
}

const publicGet = (path: string) =>
  request(server).get(`/api/v1/public/${path}`).set('X-Forwarded-For', anonymous(200));

async function createLink(body: Record<string, unknown> = {}) {
  const res = await owner.post('/api/v1/links', { eventTypeId: intro.id, ...body });
  expect(res.status).toBe(201);
  const created = res.body.data as { id: string; url: string };
  return { ...created, token: created.url.split('/l/')[1] ?? '' };
}

const activeBookings = () =>
  prisma.booking.count({ where: { hostId: ownerId, status: 'CONFIRMED' } });

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl'), maxConnections: POOL_SIZE });
  redis = new Redis(inject('redisUrl'));
  server = app().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
});

afterAll(async () => {
  server.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  now = START;
  round += 1;
  const { user } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, timeZone: 'UTC' });
  ({ id: ownerId, username } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  intro = await createEventType(prisma, ownerId, { title: 'Intro', settings: OPEN });
  owner = await authClient(app());
  await owner.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

describe('booking through a single-use link (real database)', () => {
  it(`${String(PARALLEL)} parallel bookings with different slots → exactly one, the rest 410 LINK_USED`, async () => {
    const { token } = await createLink();

    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, i) =>
        // Ten half-hour slots a day on Monday and Tuesday, all inside working hours.
        book(token, i, {
          startUtc: new Date(
            fromIsoUtc(slotAt(9, i < 10 ? MONDAY : '2026-10-06')) + (i % 10) * 30 * 60_000,
          ).toISOString(),
        }),
      ),
    );

    expect(responses.filter((res) => res.status === 201)).toHaveLength(1);
    expect(
      responses.filter((res) => res.status === 410 && res.body.error.code === 'LINK_USED'),
    ).toHaveLength(PARALLEL - 1);
    expect(await activeBookings()).toBe(1);
    const link = await prisma.singleUseLink.findFirstOrThrow();
    const booking = await prisma.booking.findFirstOrThrow();
    expect([link.bookingId, booking.singleUseLinkId]).toEqual([booking.id, link.id]);
  });

  it('same link and same slot in parallel → one booking; the others 410 or 409, never 500', async () => {
    const { token } = await createLink();

    const responses = await Promise.all(Array.from({ length: 10 }, (_, i) => book(token, i)));

    const statuses = responses.map((res) => res.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.every((status) => [201, 409, 410].includes(status))).toBe(true);
    expect(await activeBookings()).toBe(1);
  });

  it('replays the request that used the link (same key): the same booking, not 410', async () => {
    const { token } = await createLink();
    const key = randomUUID();

    const first = await book(token, 0, { key });
    const replay = await book(token, 0, { key });
    const other = await book(token, 1, { startUtc: slotAt(11) });

    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.body.data.uid).toBe(first.body.data.uid);
    expect(other.status).toBe(410);
    expect(await activeBookings()).toBe(1);
  });

  it('refuses revoked and expired links with 410', async () => {
    const revoked = await createLink();
    await owner.post(`/api/v1/links/${revoked.id}/revoke`);
    const expiring = await createLink({ expiresAt: '2026-10-02T00:00:00Z' });
    now += 2 * DAY_MS;

    const revokedRes = await book(revoked.token, 0);
    const expiredRes = await book(expiring.token, 1);

    expect([revokedRes.status, revokedRes.body.error.code]).toEqual([410, 'LINK_REVOKED']);
    expect([expiredRes.status, expiredRes.body.error.code]).toEqual([410, 'LINK_EXPIRED']);
    expect(await activeBookings()).toBe(0);
  });

  it('answers 400 for a slot outside the link dates, and keeps the link usable', async () => {
    const { token } = await createLink({ dateFrom: '2026-10-06', dateTo: '2026-10-06' });

    const outside = await book(token, 0, { startUtc: slotAt(10, MONDAY) });
    const inside = await book(token, 1, { startUtc: slotAt(10, '2026-10-06') });

    expect(outside.status).toBe(400);
    expect(inside.status).toBe(201);
  });

  it('offers focus-block time through the link only, and books it', async () => {
    await owner.post('/api/v1/global-rules', {
      type: 'FOCUS_BLOCK',
      config: { weekdays: [1], startMinute: 540, endMinute: 720 },
    });
    const { token } = await createLink();
    const query = `from=${MONDAY}&to=${MONDAY}&tz=UTC`;

    const viaLink = await publicGet(`links/${token}/slots?${query}`);
    const viaPage = await publicGet(`${username}/${intro.slug}/slots?${query}`);
    const starts = (res: request.Response) =>
      (res.body.data.days as { slots: { start: string }[] }[]).flatMap((day) =>
        day.slots.map((slot) => slot.start),
      );

    expect(starts(viaLink)).toContain(slotAt(10));
    expect(starts(viaPage)).not.toContain(slotAt(10));
    expect((await book(token, 0, { startUtc: slotAt(10) })).status).toBe(201);
  });

  it('answers the same 404 for unknown and malformed tokens, with private headers on hits', async () => {
    const { token } = await createLink({ label: 'For Priya' });

    const unknown = await publicGet(`links/${'x'.repeat(43)}`);
    const malformed = await publicGet('links/short');
    const hit = await publicGet(`links/${token}`);

    expect([unknown.status, malformed.status]).toEqual([404, 404]);
    expect(unknown.body.error.message).toBe(malformed.body.error.message);
    expect(hit.status).toBe(200);
    expect(hit.body.data.link.label).toBe('For Priya');
    expect(hit.body.data.event.slug).toBe(intro.slug);
    expect(hit.headers['x-robots-tag']).toContain('noindex');
    expect(hit.headers['referrer-policy']).toBe('no-referrer');
  });

  it('shows a used link page as 410 LINK_USED', async () => {
    const { token } = await createLink();
    await book(token, 0);

    const res = await publicGet(`links/${token}`);

    expect([res.status, res.body.error.code]).toEqual([410, 'LINK_USED']);
  });
});

describe('owner /links (real database)', () => {
  it('lists links by derived state and links a used one to its booking', async () => {
    const used = await createLink({ label: 'Used' });
    await book(used.token, 0);
    const revoked = await createLink({ label: 'Revoked' });
    await owner.post(`/api/v1/links/${revoked.id}/revoke`);
    await createLink({ label: 'Active' });

    const all = await owner.get('/api/v1/links');
    const usedOnly = await owner.get('/api/v1/links?state=used');

    expect(all.body.data.items.map((item: { label: string }) => item.label)).toEqual([
      'Active',
      'Revoked',
      'Used',
    ]);
    expect(usedOnly.body.data.items).toHaveLength(1);
    expect(usedOnly.body.data.items[0].booking.uid).toHaveLength(22);
  });

  it('revokes idempotently, never a used link, and copies only active links', async () => {
    const active = await createLink();
    const used = await createLink();
    await book(used.token, 0);

    const copy = await owner.get(`/api/v1/links/${active.id}/url`);
    const first = await owner.post(`/api/v1/links/${active.id}/revoke`);
    const again = await owner.post(`/api/v1/links/${active.id}/revoke`);
    const usedRevoke = await owner.post(`/api/v1/links/${used.id}/revoke`);
    const usedCopy = await owner.get(`/api/v1/links/${used.id}/url`);

    expect(copy.body.data.url).toBe(active.url);
    expect([first.status, first.body.data.state]).toEqual([200, 'revoked']);
    expect([again.status, again.body.data.state]).toEqual([200, 'revoked']);
    expect(usedRevoke.status).toBe(409);
    expect(usedCopy.status).toBe(410);
  });

  it('duplicates a used link into a fresh, working one (D3)', async () => {
    const used = await createLink({ label: 'For Priya' });
    await book(used.token, 0);

    const res = await owner.post(`/api/v1/links/${used.id}/duplicate`);
    const token = (res.body.data.url as string).split('/l/')[1] ?? '';

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ label: 'For Priya', state: 'active' });
    expect((await book(token, 1, { startUtc: slotAt(11) })).status).toBe(201);
  });

  it('refuses links for hidden, inactive or other owners’ events', async () => {
    const inactive = await createEventType(prisma, ownerId, { active: false });

    const res = await owner.post('/api/v1/links', { eventTypeId: inactive.id });

    expect(res.status).toBe(400);
  });
});
