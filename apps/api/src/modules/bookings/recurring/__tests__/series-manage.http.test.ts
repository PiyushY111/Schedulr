import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import ICAL from 'ical.js';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient, User } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../../__tests__/auth-client';
import type { AuthClient } from '../../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../../__tests__/helpers';
import { fixedClock } from '../../../../lib/clock';

/**
 * Phase 13 M5: after booking — the invitee's manage page lists the series and cancels one date or
 * every later one; a reschedule detaches its date; the owner cancels one or all future; the
 * series `.ics` carries the rule, its EXDATEs, its UNTIL and RECURRENCE-ID overrides.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const WEEKS = ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09'];
const at = (date: string) => `${date}T10:00:00Z`;
const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };
const RECURRING = {
  recurringEnabled: true,
  recurringFreqs: ['WEEKLY' as const],
  recurringMaxCount: 6,
};

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let owner: User;
let ownerPassword: string;
let event: EventType;
let round = 0;
let manageToken = '';
let icsPath = '';
let uids: string[] = [];

const app = () => appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) });
const ip = (n: number) => `198.52.${String(round)}.${String(n)}`;

async function ownerClient(): Promise<AuthClient> {
  const client = await authClient(app(), ip(250));
  expect(
    (await client.post('/api/v1/auth/login', { email: owner.email, password: ownerPassword }))
      .status,
  ).toBe(200);
  return client;
}

const manage = (path = '') =>
  request(server).get(`/api/v1/public/manage/${manageToken}${path}`).set('X-Forwarded-For', ip(2));

const cancelSeries = (body: Record<string, unknown>) =>
  request(server)
    .post(`/api/v1/public/manage/${manageToken}/series/cancel`)
    .set('X-Forwarded-For', ip(3))
    .send(body);

const ics = async () => {
  const res = await request(server).get(icsPath).set('X-Forwarded-For', ip(4));
  expect(res.status).toBe(200);
  return res.text;
};

/** Every instance ical.js expands from the series file, in UTC. */
function instancesOf(file: string): string[] {
  const calendar = new ICAL.Component(ICAL.parse(file));
  for (const vtimezone of calendar.getAllSubcomponents('vtimezone'))
    ICAL.TimezoneService.register(vtimezone);
  const [master, ...exceptions] = calendar
    .getAllSubcomponents('vevent')
    .map((vevent) => new ICAL.Event(vevent));
  if (master === undefined) return [];
  for (const exception of exceptions) master.relateException(exception);
  const iterator = master.iterator();
  const starts: string[] = [];
  for (;;) {
    const next = iterator.next() as ICAL.Time | undefined;
    if (next === undefined || starts.length >= 30) break;
    starts.push(master.getOccurrenceDetails(next).startDate.toJSDate().toISOString());
  }
  return starts;
}

const statusOf = async (uid: string) =>
  (await prisma.booking.findUniqueOrThrow({ where: { uid }, select: { status: true } })).status;

const eventTypes = async () =>
  (
    await prisma.domainEvent.findMany({ orderBy: { createdAt: 'asc' }, select: { type: true } })
  ).map((row) => row.type);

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
  round += 1;
  await truncateAll(prisma);
  await flushTestRedis(redis);
  const created = await createOwner(prisma, { name: 'Piyush Owner' });
  owner = created.user;
  ownerPassword = created.password;
  await createSchedule(prisma, owner.id, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  event = await createEventType(prisma, owner.id, {
    title: 'Weekly sync',
    durations: [30],
    settings: { ...OPEN, ...RECURRING },
  });
  const res = await request(server)
    .post(`/api/v1/public/bookings/${owner.username}/${event.slug}`)
    .set('X-Forwarded-For', ip(1))
    .set('Idempotency-Key', randomUUID())
    .send({
      startUtc: at(WEEKS[0] ?? ''),
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      recurrence: { freq: 'WEEKLY', count: 6 },
      form: { name: 'Sam Invitee', email: 'sam@example.com' },
    });
  expect(res.status).toBe(201);
  manageToken = new URL(res.body.data.manageUrl as string).pathname.split('/').at(-1) ?? '';
  icsPath =
    new URL(res.body.data.icsUrl as string).pathname +
    new URL(res.body.data.icsUrl as string).search;
  uids = (
    await prisma.booking.findMany({ orderBy: { occurrenceIndex: 'asc' }, select: { uid: true } })
  ).map((row) => row.uid);
  await prisma.domainEvent.deleteMany();
});

describe('the invitee’s manage page', () => {
  it('lists every date of the series', async () => {
    const res = await manage();

    expect(res.status).toBe(200);
    expect(res.body.data.series).toMatchObject({
      freq: 'WEEKLY',
      count: 6,
      timeZone: 'UTC',
      status: 'ACTIVE',
      upcoming: 6,
    });
    expect(
      (res.body.data.series.occurrences as { uid: string; startUtc: string; moved: boolean }[]).map(
        ({ uid, startUtc, moved }) => [uid, startUtc, moved],
      ),
    ).toEqual(WEEKS.map((date, index) => [uids[index], at(date), false]));
  });

  it('cancels one date: only that one, with an EXDATE and a new SEQUENCE', async () => {
    const res = await cancelSeries({ scope: 'one', uid: uids[2] });

    expect(res.status).toBe(200);
    expect(await statusOf(uids[2] ?? '')).toBe('CANCELLED');
    expect(await statusOf(uids[3] ?? '')).toBe('CONFIRMED');
    expect(await eventTypes()).toEqual(['booking.cancelled']);
    const series = await prisma.recurringSeries.findFirstOrThrow();
    expect(series).toMatchObject({ status: 'ACTIVE', icsSequence: 1, version: 2 });
    const file = await ics();
    expect(file).toContain('EXDATE;TZID=UTC:20261019T100000');
    expect(file).toContain('SEQUENCE:1');
    expect(instancesOf(file)).toEqual(
      WEEKS.filter((_, index) => index !== 2).map((date) => `${date}T10:00:00.000Z`),
    );
  });

  it('cancels every future date at once, and the series with them', async () => {
    const res = await cancelSeries({ scope: 'future', reason: 'Project ended' });

    expect(res.status).toBe(200);
    expect(res.body.data.series).toMatchObject({ status: 'CANCELLED', upcoming: 0 });
    expect(
      await prisma.booking.count({ where: { status: 'CANCELLED', cancelReason: 'Project ended' } }),
    ).toBe(6);
    expect(await eventTypes()).toEqual(['booking.series-cancelled']);
    expect(await ics()).toContain('METHOD:CANCEL');
  });

  it('keeps the dates inside the cancel notice', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { cancelMinNoticeMin: 10 * 24 * 60 },
    });

    const res = await cancelSeries({ scope: 'future' });

    expect(res.status).toBe(200);
    expect(await statusOf(uids[0] ?? '')).toBe('CONFIRMED');
    expect(await statusOf(uids[1] ?? '')).toBe('CANCELLED');
    expect((await prisma.recurringSeries.findFirstOrThrow()).untilUtc?.toISOString()).toBe(
      '2026-10-05T10:00:00.000Z',
    );
  });

  it('cancels its own date through the plain cancel too', async () => {
    const res = await request(server)
      .post(`/api/v1/public/manage/${manageToken}/cancel`)
      .set('X-Forwarded-For', ip(5))
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('CANCELLED');
    expect(res.body.data.series.upcoming).toBe(5);
  });

  it('refuses a date of another series', async () => {
    const res = await cancelSeries({ scope: 'one', uid: 'not-in-this-series' });

    expect(res.status).toBe(404);
  });

  it('reschedules one date: it leaves the rule, the series keeps its place', async () => {
    const res = await request(server)
      .post(`/api/v1/public/manage/${manageToken}/reschedule`)
      .set('X-Forwarded-For', ip(6))
      .set('Idempotency-Key', randomUUID())
      .send({ startUtc: '2026-10-06T14:00:00Z', timeZone: 'Asia/Kolkata' });

    expect(res.status).toBe(201);
    const moved = await prisma.booking.findUniqueOrThrow({ where: { uid: res.body.data.uid } });
    const series = await prisma.recurringSeries.findFirstOrThrow();
    expect(moved).toMatchObject({
      seriesId: series.id,
      occurrenceIndex: null,
      version: 1,
      icsSequence: 0,
      icsUid: moved.uid,
    });
    expect(moved.recurrenceIdUtc?.toISOString()).toBe('2026-10-05T10:00:00.000Z');
    expect(await statusOf(uids[0] ?? '')).toBe('RESCHEDULED');
    expect(series).toMatchObject({ status: 'ACTIVE', icsSequence: 1 });
    const view = await request(server)
      .get(
        `/api/v1/public/manage/${new URL(res.body.data.manageUrl as string).pathname.split('/').at(-1) ?? ''}`,
      )
      .set('X-Forwarded-For', ip(7));
    expect(view.body.data.series.occurrences[0]).toMatchObject({
      uid: moved.uid,
      startUtc: '2026-10-06T14:00:00Z',
      moved: true,
    });
    const file = await request(server)
      .get(
        new URL(res.body.data.icsUrl as string).pathname +
          new URL(res.body.data.icsUrl as string).search,
      )
      .set('X-Forwarded-For', ip(8));
    expect(file.text).toContain('RECURRENCE-ID;TZID=UTC:20261005T100000');
    expect(instancesOf(file.text)[0]).toBe('2026-10-06T14:00:00.000Z');
  });
});

describe('the owner', () => {
  it('sees the series in the booking drawer, and no reassign', async () => {
    const res = await (await ownerClient()).get(`/api/v1/bookings/${uids[1] ?? ''}`);

    expect(res.status).toBe(200);
    expect(res.body.data.series).toMatchObject({ count: 6, upcoming: 6 });
    expect(res.body.data.reassignable).toBe(false);
  });

  it('cancels one date', async () => {
    const res = await (await ownerClient()).post(`/api/v1/bookings/${uids[4] ?? ''}/cancel`, {});

    expect(res.status).toBe(200);
    expect(await statusOf(uids[4] ?? '')).toBe('CANCELLED');
    expect(await statusOf(uids[5] ?? '')).toBe('CONFIRMED');
  });

  it('cancels a date and every later one: the rule ends at the date before', async () => {
    const res = await (
      await ownerClient()
    ).post(`/api/v1/bookings/${uids[3] ?? ''}/cancel`, {
      scope: 'future',
    });

    expect(res.status).toBe(200);
    expect(await Promise.all(uids.map((uid) => statusOf(uid)))).toEqual([
      'CONFIRMED',
      'CONFIRMED',
      'CONFIRMED',
      'CANCELLED',
      'CANCELLED',
      'CANCELLED',
    ]);
    expect(await eventTypes()).toEqual(['booking.series-cancelled']);
    const file = await ics();
    expect(file).toContain('RRULE:FREQ=WEEKLY;INTERVAL=1;UNTIL=20261019T100000Z');
    expect(instancesOf(file)).toEqual(WEEKS.slice(0, 3).map((date) => `${date}T10:00:00.000Z`));
  });
});
