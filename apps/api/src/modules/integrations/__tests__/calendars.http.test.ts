import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { availabilityVersionKey } from '@scheduler/cache';
import { createPrismaClient } from '@scheduler/db';
import type { Calendar, CalendarConnection, PrismaClient } from '@scheduler/db';
import { QUEUE_PREFIX } from '@scheduler/jobs';
import {
  createCalendar,
  createCalendarConnection,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const NOW = Date.UTC(2026, 9, 5, 9);
const MISSING = '00000000-0000-4000-8000-000000000000';

let prisma: PrismaClient;
let redis: Redis;
let queue: Queue;
let ownerId: string;
let connection: CalendarConnection;
let primary: Calendar;
let reader: Calendar;
let writer: Calendar;

const app = () =>
  appWith({
    env: testEnv(),
    prisma,
    redis,
    clock: fixedClock(NOW),
    calendarSyncQueue: queue as unknown as { name: 'calendar-sync'; add: Queue['add'] },
  });

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'), { maxRetriesPerRequest: null });
  queue = new Queue('calendar-sync', { connection: redis, prefix: QUEUE_PREFIX });
});

afterAll(async () => {
  await queue.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  ({
    user: { id: ownerId },
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD }));
  connection = await createCalendarConnection(prisma, ownerId);
  primary = await createCalendar(prisma, connection, {
    isPrimary: true,
    checkConflicts: true,
    isDestination: true,
    name: 'Jane',
  });
  reader = await createCalendar(prisma, connection, { accessRole: 'reader', name: 'Holidays' });
  writer = await createCalendar(prisma, connection, { accessRole: 'writer', name: 'Team' });
});

async function owner(): Promise<AuthClient> {
  const client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  return client;
}

const jobs = async () =>
  (await queue.getJobs(['waiting', 'delayed'])).map((job) => ({
    name: job.name,
    data: job.data as unknown,
  }));

describe('PATCH /integrations/calendars/:id', () => {
  it('saves toggles, bumps availability and imports a calendar that starts blocking time', async () => {
    const client = await owner();

    const res = await client.patch(`/api/v1/integrations/calendars/${writer.id}`, {
      checkConflicts: true,
      ignoreDeclined: false,
    });

    expect(res.body.data).toMatchObject({
      id: writer.id,
      checkConflicts: true,
      ignoreDeclined: false,
      writable: true,
    });
    // Phase 9 M1: the import, plus a push channel for a calendar that now blocks time.
    expect(await jobs()).toEqual(
      expect.arrayContaining([
        { name: 'full-import', data: { calendarId: writer.id, reason: 'toggle' } },
        { name: 'watch-start', data: { calendarId: writer.id } },
      ]),
    );
    expect(await jobs()).toHaveLength(2);
    expect(await redis.get(availabilityVersionKey(ownerId))).toBe('1');
  });

  it('imports nothing for a toggle that is not "start checking"', async () => {
    const client = await owner();

    await client.patch(`/api/v1/integrations/calendars/${primary.id}`, { ignoreAllDay: true });

    expect(await jobs()).toEqual([]);
  });

  it('answers 404 for an unknown calendar and 400 for an empty patch', async () => {
    const client = await owner();

    expect(
      (await client.patch(`/api/v1/integrations/calendars/${MISSING}`, { ignoreFree: false }))
        .status,
    ).toBe(404);
    expect((await client.patch(`/api/v1/integrations/calendars/${primary.id}`, {})).status).toBe(
      400,
    );
  });
});

describe('PUT /integrations/destination', () => {
  it('swaps the destination, leaving exactly one', async () => {
    const client = await owner();

    const res = await client.put('/api/v1/integrations/destination', { calendarId: writer.id });

    expect(res.body.data.destinationCalendarId).toBe(writer.id);
    expect(await prisma.calendar.count({ where: { isDestination: true } })).toBe(1);
  });

  it('refuses a read-only calendar (400) and a connection that needs reconnecting (409)', async () => {
    const client = await owner();

    expect(
      (await client.put('/api/v1/integrations/destination', { calendarId: reader.id })).status,
    ).toBe(400);
    await prisma.calendarConnection.update({
      where: { id: connection.id },
      data: { status: 'NEEDS_RECONNECT', lastError: 'invalid_grant', lastErrorAt: new Date(NOW) },
    });
    expect(
      (await client.put('/api/v1/integrations/destination', { calendarId: writer.id })).status,
    ).toBe(409);
    expect(
      (await client.put('/api/v1/integrations/destination', { calendarId: MISSING })).status,
    ).toBe(404);
    expect((await client.get('/api/v1/integrations')).body.data.meetReady).toBe(false);
  });
});

describe('settings and refresh', () => {
  it('saves googleSendsInvites', async () => {
    const client = await owner();

    const res = await client.patch('/api/v1/integrations/settings', { googleSendsInvites: true });

    expect(res.body.data).toEqual({ googleSendsInvites: true });
    expect((await client.get('/api/v1/integrations')).body.data.settings).toEqual({
      googleSendsInvites: true,
    });
  });

  it('queues one manual import per conflict calendar, deduped within the minute', async () => {
    const client = await owner();

    const first = await client.post('/api/v1/integrations/refresh');
    const second = await client.post('/api/v1/integrations/refresh');

    expect(first.status).toBe(202);
    expect(first.body.data).toEqual({ enqueued: 1 });
    expect(second.status).toBe(202);
    expect(await jobs()).toEqual([
      { name: 'full-import', data: { calendarId: primary.id, reason: 'manual' } },
    ]);
    expect((await client.post('/api/v1/integrations/refresh')).status).toBe(429);
  });
});
