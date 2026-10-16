import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient, fromIsoDate } from '@scheduler/db';
import type { Calendar, PrismaClient } from '@scheduler/db';
import { createFakeCalendarProvider, createMemoryCalendarStore } from '@scheduler/integrations';
import type { FakeCalendarProvider } from '@scheduler/integrations';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createAttendee,
  createBooking,
  createBusyBlock,
  createCalendar,
  createCalendarConnection,
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { CSRF_HEADER } from '../../../middleware/csrf';

/** Phase 9 M7 over HTTP: the merged range, blocks against the fake Google, quick toggles. */
const EMAIL = 'calendar@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const BASE = '/api/v1/calendar';
/** Sunday 2026-10-04 noon UTC; Monday the 5th has working hours 09:00–17:00 UTC. */
const NOW = fromIsoUtc('2026-10-04T12:00:00Z');
const MONDAY = 'from=2026-10-05T00:00:00Z&to=2026-10-06T00:00:00Z';
const IP = '203.0.113.40';

let prisma: PrismaClient;
let redis: Redis;
let google: FakeCalendarProvider;
let client: AuthClient;
let ownerId: string;
let username: string;
let slug: string;
let eventTypeId: string;
let scheduleId: string;
let calendar: Calendar;
let slotsIp = 50;

const app = () =>
  appWith({
    env: testEnv(),
    prisma,
    redis,
    clock: fixedClock(NOW),
    calendarProvider: google,
  });

const at = (iso: string) => new Date(iso);

const slots = async () => {
  slotsIp += 1;
  const res = await request(app())
    .get(`/api/v1/public/${username}/${slug}/slots?from=2026-10-05&to=2026-10-05&tz=UTC`)
    .set('X-Forwarded-For', `198.51.100.${String(slotsIp)}`);
  expect(res.status).toBe(200);
  return (res.body.data.days as { slots: { start: string }[] }[]).flatMap((day) =>
    day.slots.map((slot) => slot.start.slice(11, 16)),
  );
};

const postBlock = (body: object, key?: string) => {
  const req = client.agent
    .post(`${BASE}/blocks`)
    .set('X-Forwarded-For', IP)
    .set(CSRF_HEADER, client.csrfToken);
  return (key === undefined ? req : req.set('Idempotency-Key', key)).send(body);
};

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  google = createFakeCalendarProvider(createMemoryCalendarStore(), () => NOW);
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  await google.reset(['jane@example.com']);
  const { user } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, timeZone: 'UTC' });
  ({ id: ownerId, username } = user);
  ({ id: scheduleId } = await createSchedule(prisma, ownerId, {
    isDefault: true,
    timeZone: 'UTC',
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  }));
  ({ id: eventTypeId, slug } = await createEventType(prisma, ownerId, {
    title: 'Intro call',
    durations: [30],
    defaultDuration: 30,
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  }));
  const connection = await createCalendarConnection(prisma, ownerId);
  calendar = await createCalendar(prisma, connection, {
    name: 'Work',
    externalId: 'jane@example.com',
    isPrimary: true,
    checkConflicts: true,
    isDestination: true,
    lastSyncedAt: new Date(NOW - 5_000),
  });
  client = await authClient(app(), IP);
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

describe('GET /calendar', () => {
  it('is 401 anonymously', async () => {
    await request(app()).get(`${BASE}?${MONDAY}`).expect(401);
  });

  it('refuses a range over 42 days', async () => {
    const res = await client.get(`${BASE}?from=2026-10-01T00:00:00Z&to=2026-11-13T00:00:00Z`);

    expect(res.status).toBe(400);
  });

  it('merges a booking, its own Google event, other busy time, a holiday and a vacation', async () => {
    const booking = await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId },
      { startUtc: at('2026-10-05T10:00:00Z'), title: 'Intro call', externalEventId: 'schown' },
    );
    await createAttendee(prisma, booking.id, { name: 'Sam Lee' });
    await createBusyBlock(prisma, calendar.id, {
      externalEventId: 'schown',
      bookingId: booking.id,
      startUtc: at('2026-10-05T10:00:00Z'),
      endUtc: at('2026-10-05T10:30:00Z'),
    });
    await createBusyBlock(prisma, calendar.id, {
      externalEventId: 'dentist',
      startUtc: at('2026-10-05T13:00:00Z'),
      endUtc: at('2026-10-05T14:00:00Z'),
    });
    await createBusyBlock(prisma, calendar.id, {
      externalEventId: 'offsite',
      isAllDay: true,
      startUtc: at('2026-10-06T00:00:00Z'),
      endUtc: at('2026-10-07T00:00:00Z'),
    });
    await prisma.dateOverride.create({
      data: {
        scheduleId,
        date: fromIsoDate('2026-10-05'),
        unavailable: true,
        source: 'HOLIDAY',
        holidayKey: 'IN:2026-10-05:test-day',
      },
    });
    await prisma.vacationPeriod.create({
      data: { ownerId, startDate: fromIsoDate('2026-10-06'), endDate: fromIsoDate('2026-10-07') },
    });

    const res = await client.get(`${BASE}?from=2026-10-05T00:00:00Z&to=2026-10-07T00:00:00Z`);

    expect(res.status).toBe(200);
    const items = res.body.data.items as { kind: string; isAllDay?: boolean }[];
    expect(items.map((item) => item.kind)).toEqual([
      'holiday',
      'booking',
      'busy',
      'vacation',
      'busy',
    ]);
    expect(items[1]).toMatchObject({ title: 'Intro call · Sam Lee', id: booking.uid });
    expect(items[4]).toMatchObject({ isAllDay: true });
    expect(res.body.data.meta).toMatchObject({
      pausedAt: null,
      canBlock: true,
      lastSyncedAt: '2026-10-04T11:59:55Z',
    });
  });
});

describe('blocks', () => {
  const body = { startUtc: '2026-10-05T10:00:00Z', endUtc: '2026-10-05T11:00:00Z' };
  const KEY = 'block-key-000000001';

  it('creates a tagged Google event and a busy row, hides the slots, and deletes both', async () => {
    const created = await postBlock(body, KEY);

    expect(created.status).toBe(201);
    const { externalEventId, id: blockId } = created.body.data.block as {
      externalEventId: string;
      id: string;
    };
    expect(await google.inspect('jane@example.com')).toEqual([
      expect.objectContaining({ id: externalEventId, blockId, transparency: 'opaque' }),
    ]);
    expect(
      await prisma.busyBlock.findFirst({ where: { calendarId: calendar.id, externalEventId } }),
    ).toMatchObject({ blockId });
    expect(await slots()).not.toContain('10:00');

    const range = await client.get(`${BASE}?${MONDAY}`);
    expect(range.body.data.items).toContainEqual(
      expect.objectContaining({ kind: 'block', externalEventId }),
    );

    expect((await client.delete(`${BASE}/blocks/${externalEventId}`)).status).toBe(204);
    expect(await prisma.busyBlock.count({ where: { externalEventId } })).toBe(0);
    expect(await slots()).toContain('10:00');
  });

  it('replays an Idempotency-Key without a second event', async () => {
    await postBlock(body, KEY).expect(201);
    const again = await postBlock(body, KEY);

    expect(again.status).toBe(200);
    expect(again.body.data.created).toBe(false);
    expect(await google.inspect('jane@example.com')).toHaveLength(1);
  });

  it('is a 409 without a destination calendar', async () => {
    await prisma.calendar.update({ where: { id: calendar.id }, data: { isDestination: false } });

    const res = await postBlock(body);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('is a 404 for an unknown block id', async () => {
    expect((await client.delete(`${BASE}/blocks/blkunknown0`)).status).toBe(404);
  });
});

describe('quick toggles', () => {
  it('pause hides every slot until resumed', async () => {
    expect((await client.post(`${BASE}/quick/pause`)).body.data.pausedAt).toBe(
      '2026-10-04T12:00:00Z',
    );
    expect(await slots()).toEqual([]);

    await client.delete(`${BASE}/quick/pause`);
    expect(await slots()).not.toEqual([]);
  });

  it('block-tomorrow closes Monday once (idempotent)', async () => {
    const first = await client.post(`${BASE}/quick/block-tomorrow`);
    const second = await client.post(`${BASE}/quick/block-tomorrow`);

    expect(first.body.data).toEqual({ created: true, date: '2026-10-05' });
    expect(second.body.data).toEqual({ created: false, date: '2026-10-05' });
    expect(await prisma.dateOverride.count({ where: { scheduleId, source: 'QUICK_BLOCK' } })).toBe(
      1,
    );
    expect(await slots()).toEqual([]);
  });

  it('block-rest-of-today on a Sunday without hours is a 200 no-op', async () => {
    const res = await client.post(`${BASE}/quick/block-rest-of-today`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ created: false });
  });
});
