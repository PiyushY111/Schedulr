import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient, User } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createBooking,
  createCoHost,
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../../__tests__/helpers';
import { fixedClock } from '../../../../lib/clock';
import { SERIES_TX_TIMEOUT_MS } from '../book-series.service';

/**
 * Phase 13 M5: a series books every date or none. Each date is checked like a single booking
 * (hours, notice, window, limits, busy time) inside one transaction, and the limits count the
 * series' own earlier dates.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
/** Mondays 10:00 UTC from 5 Oct 2026. */
const WEEKS = ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09'];
const at = (date: string) => `${date}T10:00:00Z`;
const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };
const RECURRING = {
  recurringEnabled: true,
  recurringFreqs: ['WEEKLY' as const, 'BIWEEKLY' as const],
  recurringMaxCount: 6,
};
const WEEKDAYS = (startMinute: number, endMinute: number) =>
  [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute, endMinute }));

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let owner: User;
let ownerPassword: string;
let event: EventType;
let round = 0;

const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });
const ip = (n: number) => `198.51.${String(round)}.${String(n)}`;

function book(
  overrides: Record<string, unknown> = {},
  {
    key = randomUUID(),
    slug = event.slug,
    from = 1,
  }: { key?: string; slug?: string; from?: number } = {},
) {
  return request(server)
    .post(`/api/v1/public/bookings/${owner.username}/${slug}`)
    .set('X-Forwarded-For', ip(from))
    .set('Idempotency-Key', key)
    .send({
      startUtc: at(WEEKS[0] ?? ''),
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      recurrence: { freq: 'WEEKLY', count: 6 },
      form: { name: 'Sam Invitee', email: 'sam@example.com' },
      ...overrides,
    });
}

function preview(body: Record<string, unknown> = {}) {
  return request(server)
    .post(`/api/v1/public/series/${owner.username}/${event.slug}/preview`)
    .set('X-Forwarded-For', ip(90))
    .send({
      startUtc: at(WEEKS[0] ?? ''),
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      recurrence: { freq: 'WEEKLY', count: 6 },
      ...body,
    });
}

const busyAt = (date: string, hostId = owner.id) =>
  createBooking(prisma, { hostId, eventTypeId: event.id }, { startUtc: new Date(at(date)) });

const seriesBookings = () =>
  prisma.booking.findMany({
    where: { seriesId: { not: null } },
    orderBy: { occurrenceIndex: 'asc' },
    select: {
      seriesId: true,
      occurrenceIndex: true,
      startUtc: true,
      status: true,
      hostId: true,
      idempotencyKey: true,
    },
  });

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl'), maxConnections: 20 });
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
  round += 1;
  await truncateAll(prisma);
  await flushTestRedis(redis);
  const created = await createOwner(prisma, { name: 'Piyush Owner' });
  owner = created.user;
  ownerPassword = created.password;
  await createSchedule(prisma, owner.id, { isDefault: true, rules: WEEKDAYS(540, 1020) });
  event = await createEventType(prisma, owner.id, {
    title: 'Weekly sync',
    durations: [30],
    settings: { ...OPEN, ...RECURRING },
  });
});

describe('POST /public/bookings with a recurrence', () => {
  it('books all six dates in one go', async () => {
    const res = await book();

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ startUtc: at(WEEKS[0] ?? ''), status: 'CONFIRMED' });
    expect(res.body.data.series).toEqual({
      freq: 'WEEKLY',
      occurrences: WEEKS.map((date) => ({
        startUtc: at(date),
        endUtc: `${date}T10:30:00Z`,
      })),
    });
    const rows = await seriesBookings();
    expect(rows.map((row) => row.occurrenceIndex)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(rows.map((row) => row.startUtc.toISOString())).toEqual(
      WEEKS.map((date) => `${date}T10:00:00.000Z`),
    );
    expect(new Set(rows.map((row) => row.seriesId)).size).toBe(1);
    expect(rows.every((row) => row.status === 'CONFIRMED')).toBe(true);
    // The key belongs to the series (its first date); the others carry none.
    expect(rows.filter((row) => row.idempotencyKey !== null)).toHaveLength(1);
    const series = await prisma.recurringSeries.findFirstOrThrow();
    expect(series).toMatchObject({
      freq: 'WEEKLY',
      count: 6,
      timeZone: 'UTC',
      startLocal: '2026-10-05T10:00',
      rrule: 'FREQ=WEEKLY;INTERVAL=1;COUNT=6',
      status: 'ACTIVE',
      organizerId: owner.id,
    });
    const events = await prisma.domainEvent.findMany({ select: { type: true, payload: true } });
    expect(events.map((row) => row.type)).toEqual(['booking.series-created']);
    expect((events[0]?.payload as { bookingIds: string[] }).bookingIds).toHaveLength(6);
  });

  it('books nothing and names the busy date when one is taken', async () => {
    await busyAt(WEEKS[2] ?? '');

    const res = await book();

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SERIES_CONFLICT');
    expect(res.body.error.details.conflicts).toEqual([
      { index: 2, startUtc: at(WEEKS[2] ?? ''), reason: 'taken' },
    ]);
    expect(await prisma.booking.count()).toBe(1);
    expect(await prisma.recurringSeries.count()).toBe(0);
    expect(await prisma.domainEvent.count()).toBe(0);
  });

  it('reports every date that refuses', async () => {
    await busyAt(WEEKS[1] ?? '');
    await busyAt(WEEKS[4] ?? '');

    const res = await book();

    expect(res.status).toBe(409);
    expect(
      (res.body.error.details.conflicts as { index: number }[]).map((conflict) => conflict.index),
    ).toEqual([1, 4]);
  });

  it('counts its own earlier dates toward the weekly limit', async () => {
    // The series keeps Kolkata time (no DST); the host week is New York's. When US clocks go
    // back, Monday 00:30 New York becomes Sunday 23:30: both dates land in one host week.
    await prisma.schedule.updateMany({ data: { isDefault: false } });
    await createSchedule(prisma, owner.id, {
      isDefault: true,
      timeZone: 'America/New_York',
      rules: [7, 1].map((weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })),
    });
    const limited = await createEventType(prisma, owner.id, {
      durations: [30],
      settings: {
        ...OPEN,
        ...RECURRING,
        weeklyLimit: 1,
        timeZoneMode: 'FIXED',
        fixedTimeZone: 'Asia/Kolkata',
      },
    });

    const res = await book(
      { startUtc: '2026-10-26T04:30:00Z', recurrence: { freq: 'WEEKLY', count: 2 } },
      { slug: limited.slug },
    );

    expect(res.status).toBe(409);
    expect(res.body.error.details.conflicts).toEqual([
      { index: 1, startUtc: '2026-11-02T04:30:00Z', reason: 'limit' },
    ]);
    expect(await prisma.booking.count()).toBe(0);
  });

  it('keeps a fixed zone’s wall time and stores that zone', async () => {
    const fixed = await createEventType(prisma, owner.id, {
      durations: [30],
      settings: { ...OPEN, ...RECURRING, timeZoneMode: 'FIXED', fixedTimeZone: 'Asia/Kolkata' },
    });

    const res = await book({ recurrence: { freq: 'BIWEEKLY', count: 2 } }, { slug: fixed.slug });

    expect(res.status).toBe(201);
    expect(await prisma.recurringSeries.findFirstOrThrow()).toMatchObject({
      timeZone: 'Asia/Kolkata',
      startLocal: '2026-10-05T15:30',
      rrule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=2',
    });
    expect(res.body.data.series.occurrences[1].startUtc).toBe(at('2026-10-19'));
  });

  it.each([
    ['repeating is off', { recurringEnabled: false }, { freq: 'WEEKLY', count: 2 }],
    [
      'the frequency is not offered',
      { recurringFreqs: ['WEEKLY' as const] },
      { freq: 'BIWEEKLY', count: 2 },
    ],
    [
      'the count is over the event’s maximum',
      { recurringMaxCount: 3 },
      { freq: 'WEEKLY', count: 4 },
    ],
  ])('refuses a series when %s', async (_name, settings, recurrence) => {
    await prisma.eventTypeSettings.update({ where: { eventTypeId: event.id }, data: settings });

    const res = await book({ recurrence });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.fieldErrors.recurrence).toBeDefined();
    expect(await prisma.booking.count()).toBe(0);
  });

  it('answers a retried key with the same series', async () => {
    const key = randomUUID();

    const first = await book({}, { key });
    const again = await book({}, { key });

    expect(again.status).toBe(201);
    expect(again.body.data.uid).toBe(first.body.data.uid);
    expect(again.body.data.series.occurrences).toHaveLength(6);
    expect(await prisma.booking.count()).toBe(6);
  });

  it('lets exactly one of a series and a single booking win an overlapping date', async () => {
    const [series, single] = await Promise.all([
      book(),
      book({ startUtc: at(WEEKS[3] ?? ''), recurrence: undefined }, { from: 2 }),
    ]);

    expect([series.status, single.status].sort()).toEqual([201, 409]);
    const total = await prisma.booking.count();
    expect(total).toBe(series.status === 201 ? 6 : 1);
  });
});

describe('POST /public/series/:username/:eventSlug/preview', () => {
  it('says which dates are free, in the series zone', async () => {
    await busyAt(WEEKS[3] ?? '');

    const res = await preview();

    expect(res.status).toBe(200);
    expect(res.body.data.zone).toBe('UTC');
    expect(res.body.data.bookable).toBe(false);
    expect(
      (res.body.data.occurrences as { available: boolean; reason: string | null }[]).map(
        ({ available, reason }) => [available, reason],
      ),
    ).toEqual([
      [true, null],
      [true, null],
      [true, null],
      [false, 'taken'],
      [true, null],
      [true, null],
    ]);
  });

  it('refuses a recurrence the event does not offer', async () => {
    const res = await preview({ recurrence: { freq: 'WEEKLY', count: 7 } });

    expect(res.status).toBe(400);
  });
});

describe('multi-host series', () => {
  let alex: User;

  beforeEach(async () => {
    alex = (await createCoHost(prisma, owner.id, { name: 'Alex Host' })).user;
    await createSchedule(prisma, alex.id, { isDefault: true, rules: WEEKDAYS(540, 1020) });
  });

  async function setHosts(kind: 'ROUND_ROBIN' | 'COLLECTIVE') {
    const client = await authClient(app(), ip(200));
    expect(
      (await client.post('/api/v1/auth/login', { email: owner.email, password: ownerPassword }))
        .status,
    ).toBe(200);
    const res = await client.put(`/api/v1/event-types/${event.id}/hosts`, {
      kind,
      hosts: [{ userId: owner.id }, { userId: alex.id }],
    });
    expect(res.status).toBe(200);
  }

  it('round robin: gives the whole series to one host free on every date', async () => {
    await setHosts('ROUND_ROBIN');
    await busyAt(WEEKS[2] ?? '', owner.id);

    const res = await book();

    expect(res.status).toBe(201);
    const rows = await seriesBookings();
    expect(rows).toHaveLength(6);
    expect(new Set(rows.map((row) => row.hostId))).toEqual(new Set([alex.id]));
    expect((await prisma.recurringSeries.findFirstOrThrow()).organizerId).toBe(alex.id);
  });

  it('round robin: refuses when no host is free on every date', async () => {
    await setHosts('ROUND_ROBIN');
    await busyAt(WEEKS[1] ?? '', owner.id);
    await busyAt(WEEKS[3] ?? '', alex.id);

    const res = await book();

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SERIES_CONFLICT');
    expect((res.body.error.details.conflicts as unknown[]).length).toBeGreaterThan(0);
    expect(await prisma.recurringSeries.count()).toBe(0);
  });

  it('round robin: a date of a series is not reassigned', async () => {
    await setHosts('ROUND_ROBIN');
    const booked = await book();
    const client = await authClient(app(), ip(201));
    await client.post('/api/v1/auth/login', { email: owner.email, password: ownerPassword });

    const res = await client.post(`/api/v1/bookings/${String(booked.body.data.uid)}/reassign`, {});

    expect(res.status).toBe(409);
  });

  it('collective: books 24 dates for every host within the transaction budget', async () => {
    await setHosts('COLLECTIVE');
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { recurringMaxCount: 24 },
    });

    const started = performance.now();
    const res = await book({ recurrence: { freq: 'WEEKLY', count: 24 } });
    const tookMs = performance.now() - started;

    expect(res.status).toBe(201);
    expect(await prisma.bookingHost.count()).toBe(48);
    // Benchmarked: well under the 15 s transaction timeout (≈0.25 s locally).
    expect(tookMs).toBeLessThan(SERIES_TX_TIMEOUT_MS / 2);
  });

  it('collective: needs every host on every date', async () => {
    await setHosts('COLLECTIVE');
    await busyAt(WEEKS[4] ?? '', alex.id);

    const res = await book();

    expect(res.status).toBe(409);
    expect(res.body.error.details.conflicts).toEqual([
      { index: 4, startUtc: at(WEEKS[4] ?? ''), reason: 'taken' },
    ]);
  });
});
