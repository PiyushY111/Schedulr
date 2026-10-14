import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createBusyBlock,
  createCalendar,
  createCalendarConnection,
  createEventType,
  createOwner,
  createQuestion,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import type { Clock } from '../../../lib/clock';

/**
 * Phase 11 M3 against real Postgres and Redis: a one-off meeting is a single-use link with its own
 * hidden event (title, duration, place), bookable only in its windows ∩ real availability.
 */

/** Thursday 2026-10-01 12:00 UTC; the owner (UTC) works Mon–Fri 09–17. */
const START = fromIsoUtc('2026-10-01T12:00:00Z');
const PASSWORD = 'violet-teapot-orbit-42';
const EMAIL = 'host@example.test';

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let ownerId: string;
let username: string;
let owner: AuthClient;
let round = 0;
const clock: Clock = { now: () => START };

const app = () => appWith({ env: testEnv(), prisma, redis, clock });
const ip = (n = 1) => `198.51.${String(round)}.${String(n)}`;
const window = (start: string, end: string) => ({
  startUtc: `2026-10-05T${start}:00Z`,
  endUtc: `2026-10-05T${end}:00Z`,
});

const ONE_OFF = {
  title: 'Coffee with Priya',
  durationMin: 45,
  location: { kind: 'in_person', address: 'Blue Tokai, Indiranagar' },
  // Monday 07:00–09:00 is outside the weekly hours: the windows decide.
  windows: [window('07:00', '09:00')],
};

async function createOneOff(body: Record<string, unknown> = {}) {
  return owner.post('/api/v1/one-off-meetings', { ...ONE_OFF, ...body });
}

const tokenOf = (res: request.Response) => (res.body.data.url as string).split('/l/')[1] ?? '';

const slotsVia = async (token: string) => {
  const res = await request(server)
    .get(`/api/v1/public/links/${token}/slots?from=2026-10-05&to=2026-10-05&tz=UTC`)
    .set('X-Forwarded-For', ip(200));
  return (res.body.data.days as { slots: { start: string }[] }[]).flatMap((day) =>
    day.slots.map((slot) => slot.start),
  );
};

function book(token: string, startUtc: string, index = 0) {
  return request(server)
    .post('/api/v1/public/bookings')
    .set('X-Forwarded-For', ip(index + 1))
    .set('Idempotency-Key', randomUUID())
    .send({
      singleUseToken: token,
      startUtc,
      durationMin: 45,
      timeZone: 'UTC',
      form: { name: 'Priya Rao', email: 'priya@test.dev' },
    });
}

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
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
  round += 1;
  const { user } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, timeZone: 'UTC' });
  ({ id: ownerId, username } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  owner = await authClient(app());
  await owner.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

describe('POST /one-off-meetings', () => {
  it('creates a hidden ONE_OFF event and its link; touching windows merge', async () => {
    const res = await createOneOff({
      windows: [window('08:00', '09:00'), window('07:00', '08:00')],
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      kind: 'ONE_OFF',
      state: 'active',
      eventTitle: 'Coffee with Priya',
      windows: [{ startUtc: '2026-10-05T07:00:00Z', endUtc: '2026-10-05T09:00:00Z' }],
      expiresAt: '2026-10-05T09:00:00Z',
    });
    const hidden = await prisma.eventType.findFirstOrThrow({ where: { kind: 'ONE_OFF' } });
    expect([hidden.visibility, hidden.durations, hidden.title]).toEqual([
      'HIDDEN',
      [45],
      'Coffee with Priya',
    ]);
  });

  it.each([
    ['overlapping windows', [window('07:00', '08:30'), window('08:00', '09:00')]],
    ['a window shorter than the meeting', [window('07:00', '07:30')]],
  ])('refuses %s with 400', async (_label, windows) => {
    const res = await createOneOff({ windows });

    expect(res.status).toBe(400);
    expect(await prisma.singleUseLink.count()).toBe(0);
  });

  it('answers the windows ∩ free time (a Google busy block removes its part)', async () => {
    const connection = await createCalendarConnection(prisma, ownerId);
    const calendar = await createCalendar(prisma, connection, {
      checkConflicts: true,
      lastSyncedAt: new Date(START),
    });
    await createBusyBlock(prisma, calendar.id, {
      startUtc: new Date('2026-10-05T08:00:00Z'),
      endUtc: new Date('2026-10-05T09:00:00Z'),
    });

    const res = await createOneOff();
    const slots = await slotsVia(tokenOf(res));

    // 45-minute starts every 15 minutes: 07:00 and 07:15 end by 08:00, when the block starts.
    expect(res.body.data.effectiveWindows).toEqual([
      { startUtc: '2026-10-05T07:00:00Z', endUtc: '2026-10-05T08:00:00Z' },
    ]);
    expect(slots).toEqual(['2026-10-05T07:00:00Z', '2026-10-05T07:15:00Z']);
  });

  it('copies questions and settings from a base event', async () => {
    const base = await createEventType(prisma, ownerId, { settings: { bufferAfterMin: 15 } });
    await createQuestion(prisma, base.id, { label: 'Agenda', required: true });

    await createOneOff({ baseEventTypeId: base.id });

    const hidden = await prisma.eventType.findFirstOrThrow({
      where: { kind: 'ONE_OFF' },
      include: { settings: true, questions: true },
    });
    expect(hidden.settings?.bufferAfterMin).toBe(15);
    expect(hidden.questions.map((question) => question.label)).toEqual(['Agenda']);
  });
});

describe('booking a one-off', () => {
  it('books the hidden event: custom title, duration and place, in the booking and its .ics', async () => {
    const token = tokenOf(await createOneOff());

    const res = await book(token, '2026-10-05T07:00:00Z');

    expect(res.status).toBe(201);
    expect(res.body.data.title).toBe('Coffee with Priya');
    const booking = await prisma.booking.findFirstOrThrow();
    expect([booking.title, booking.durationMin]).toEqual(['Coffee with Priya', 45]);
    expect(booking.location).toMatchObject({ location: { kind: 'in_person' } });
    const ics = await request(server)
      .get(
        new URL(res.body.data.icsUrl as string).pathname +
          new URL(res.body.data.icsUrl as string).search,
      )
      .set('X-Forwarded-For', ip(50));
    expect(ics.text).toContain('SUMMARY:Coffee with Priya');
  });

  it('refuses a time outside the windows with 400', async () => {
    const token = tokenOf(await createOneOff());

    const res = await book(token, '2026-10-05T10:00:00Z');

    expect(res.status).toBe(400);
  });

  it('shows the hidden event through its link only, never on the profile or the event list', async () => {
    const token = tokenOf(await createOneOff());

    const page = await request(server)
      .get(`/api/v1/public/links/${token}`)
      .set('X-Forwarded-For', ip(60));
    const profile = await request(server)
      .get(`/api/v1/public/${username}`)
      .set('X-Forwarded-For', ip(61));
    const list = await owner.get('/api/v1/event-types');

    expect(page.status).toBe(200);
    expect(page.body.data.event.title).toBe('Coffee with Priya');
    expect(profile.body.data.events).toEqual([]);
    expect(list.body.data).toEqual([]);
  });

  it('reschedules inside the windows through the manage link', async () => {
    const token = tokenOf(await createOneOff());
    const booked = await book(token, '2026-10-05T07:00:00Z');
    const manage = (booked.body.data.manageUrl as string).split('/manage/')[1] ?? '';

    const slots = await request(server)
      .get(`/api/v1/public/manage/${manage}/slots?from=2026-10-05&to=2026-10-05&tz=UTC`)
      .set('X-Forwarded-For', ip(70));
    const moved = await request(server)
      .post(`/api/v1/public/manage/${manage}/reschedule`)
      .set('X-Forwarded-For', ip(71))
      .set('Idempotency-Key', randomUUID())
      .send({ startUtc: '2026-10-05T08:15:00Z', timeZone: 'UTC' });

    expect(slots.status).toBe(200);
    expect(moved.status).toBe(201);
  });
});

describe('the hidden event lives as long as the link can book', () => {
  it('is retired when the link is revoked unused, and the link says "revoked"', async () => {
    const created = await createOneOff();

    await owner.post(`/api/v1/links/${created.body.data.id as string}/revoke`);
    const page = await request(server)
      .get(`/api/v1/public/links/${tokenOf(created)}`)
      .set('X-Forwarded-For', ip(80));

    const hidden = await prisma.eventType.findFirstOrThrow({ where: { kind: 'ONE_OFF' } });
    expect(hidden.deletedAt).not.toBeNull();
    expect([page.status, page.body.error.code]).toEqual([410, 'LINK_REVOKED']);
  });

  it('is kept once the link was used', async () => {
    const token = tokenOf(await createOneOff());
    await book(token, '2026-10-05T07:00:00Z');

    const hidden = await prisma.eventType.findFirstOrThrow({ where: { kind: 'ONE_OFF' } });
    expect(hidden.deletedAt).toBeNull();
  });
});
