import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { addDays, todayIn } from '@scheduler/shared';
import { createOwner, createSchedule, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const MISSING = '00000000-0000-4000-8000-000000000000';
const ZONE = 'Asia/Kolkata';

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let client: AuthClient;
let base: string;
const app = () => appWith({ env: testEnv(), prisma, redis });

/** Dates a week or more ahead in the schedule zone, so "not in the past" always holds. */
const ahead = (days: number) => addDays(todayIn(ZONE), 7 + days);

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  await truncateAll(prisma);
  await flushTestRedis(redis);
  ({
    user: { id: ownerId },
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD }));
  client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await prisma.schedule.deleteMany();
  const schedule = await createSchedule(prisma, ownerId, { isDefault: true, timeZone: ZONE });
  base = `/api/v1/schedules/${schedule.id}/overrides`;
});

const unavailable = (dates: string[]) => ({ dates, unavailable: true, ranges: [] });
const hours = (dates: string[], ranges: { startMinute: number; endMinute: number }[]) => ({
  dates,
  unavailable: false,
  ranges,
});
const list = (from: string, to: string) => client.get(`${base}?from=${from}&to=${to}`);

describe('POST /schedules/:id/overrides/bulk', () => {
  it('creates, then updates in place (no duplicates)', async () => {
    const [a, b, c] = [ahead(0), ahead(1), ahead(2)];

    const created = await client.post(`${base}/bulk`, unavailable([c, a, b]));
    const updated = await client.post(
      `${base}/bulk`,
      hours(
        [a, b],
        [
          { startMinute: 720, endMinute: 780 },
          { startMinute: 540, endMinute: 720 },
        ],
      ),
    );

    expect(created.status).toBe(200);
    expect(created.body.data.map((row: { date: string }) => row.date)).toEqual([a, b, c]);
    expect(updated.body.data).toEqual([
      expect.objectContaining({
        date: a,
        unavailable: false,
        ranges: [{ startMinute: 540, endMinute: 780 }],
        source: 'MANUAL',
      }),
      expect.objectContaining({ date: b, unavailable: false }),
    ]);
    expect(await prisma.dateOverride.count()).toBe(3);
    const rows = (await list(a, c)).body.data;
    expect(rows).toEqual([
      expect.objectContaining({ date: a, unavailable: false }),
      expect.objectContaining({ date: b, unavailable: false }),
      { id: expect.any(String), date: c, unavailable: true, ranges: [], source: 'MANUAL' },
    ]);
  });

  it('turns an imported holiday into a manual override when edited', async () => {
    const schedule = await prisma.schedule.findFirstOrThrow();
    await prisma.dateOverride.create({
      data: {
        scheduleId: schedule.id,
        date: new Date(`${ahead(0)}T00:00:00Z`),
        unavailable: true,
        source: 'HOLIDAY',
        holidayKey: 'IN:holiday',
      },
    });

    const res = await client.post(
      `${base}/bulk`,
      hours([ahead(0)], [{ startMinute: 540, endMinute: 600 }]),
    );

    expect(res.body.data[0]).toMatchObject({ source: 'MANUAL', unavailable: false });
    const row = await prisma.dateOverride.findFirstOrThrow({ where: { scheduleId: schedule.id } });
    expect(row.holidayKey).toBeNull();
  });

  it.each([
    [
      'unavailable with hours',
      { dates: [ahead(0)], unavailable: true, ranges: [{ startMinute: 540, endMinute: 600 }] },
      ['ranges'],
    ],
    ['available without hours', { dates: [ahead(0)], unavailable: false, ranges: [] }, ['ranges']],
    [
      'overlapping hours',
      hours(
        [ahead(0)],
        [
          { startMinute: 540, endMinute: 660 },
          { startMinute: 600, endMinute: 700 },
        ],
      ),
      ['ranges', 1],
    ],
  ])('rejects %s', async (_label, body, path) => {
    const res = await client.post(`${base}/bulk`, body);

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues[0].path).toEqual(path);
  });

  it('rejects a date that is already past in the schedule zone, naming it', async () => {
    const yesterday = addDays(todayIn(ZONE), -1);

    const res = await client.post(`${base}/bulk`, unavailable([ahead(0), yesterday]));

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues).toEqual([
      { path: ['dates', 1], message: 'This date is in the past' },
    ]);
    expect(await prisma.dateOverride.count()).toBe(0);
  });

  it('accepts today in the schedule zone', async () => {
    const res = await client.post(`${base}/bulk`, unavailable([todayIn(ZONE)]));

    expect(res.status).toBe(200);
  });
});

describe('GET /schedules/:id/overrides', () => {
  it('filters inclusively on both ends', async () => {
    await client.post(`${base}/bulk`, unavailable([ahead(0), ahead(1), ahead(2), ahead(3)]));

    const res = await list(ahead(1), ahead(2));

    expect(res.body.data.map((row: { date: string }) => row.date)).toEqual([ahead(1), ahead(2)]);
  });

  it.each([
    ['more than 400 days', '2026-01-01', '2027-02-05'],
    ['an end before the start', '2026-01-02', '2026-01-01'],
    ['a malformed date', '2026-1-1', '2026-01-02'],
  ])('rejects %s', async (_label, from, to) => {
    expect((await list(from, to)).status).toBe(400);
  });

  it('answers 404 for an unknown schedule', async () => {
    const res = await client.get(
      `/api/v1/schedules/${MISSING}/overrides?from=2026-01-01&to=2026-01-02`,
    );

    expect(res.status).toBe(404);
  });
});

describe('deleting overrides', () => {
  it('deletes one by id; a second delete is 404', async () => {
    const created = await client.post(`${base}/bulk`, unavailable([ahead(0)]));
    const id = String(created.body.data[0].id);

    expect((await client.delete(`${base}/${id}`)).status).toBe(204);
    expect((await client.delete(`${base}/${id}`)).status).toBe(404);
  });

  it('deletes by dates and returns the count', async () => {
    await client.post(`${base}/bulk`, unavailable([ahead(0), ahead(1), ahead(2)]));

    const res = await client.post(`${base}/delete`, { dates: [ahead(0), ahead(2), ahead(5)] });

    expect(res.body.data).toEqual({ deleted: 2 });
    expect(
      (await list(ahead(0), ahead(5))).body.data.map((row: { date: string }) => row.date),
    ).toEqual([ahead(1)]);
  });

  it.each([
    [
      'bulk',
      () => client.post(`/api/v1/schedules/${MISSING}/overrides/bulk`, unavailable([ahead(0)])),
    ],
    [
      'delete by dates',
      () => client.post(`/api/v1/schedules/${MISSING}/overrides/delete`, { dates: [ahead(0)] }),
    ],
    ['delete one', () => client.delete(`/api/v1/schedules/${MISSING}/overrides/${MISSING}`)],
  ])('%s → 404 for an unknown schedule', async (_label, call) => {
    expect((await call()).status).toBe(404);
  });
});

describe.each(['America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Kiritimati'])(
  'with the server process in %s',
  (processZone) => {
    beforeAll(() => {
      vi.stubEnv('TZ', processZone);
    });

    afterAll(() => {
      vi.unstubAllEnvs();
    });

    it('stores and returns the same dates', async () => {
      // Guards the premise: the zone change reached Date (local midnight is not UTC midnight).
      expect(new Date(2026, 0, 1).getTimezoneOffset()).not.toBe(0);

      const dates = [ahead(0), ahead(30), ahead(200)];

      const created = await client.post(`${base}/bulk`, unavailable(dates));
      const read = await list(ahead(0), ahead(200));

      expect(created.body.data.map((row: { date: string }) => row.date)).toEqual(dates);
      expect(read.body.data.map((row: { date: string }) => row.date)).toEqual(dates);
    });
  },
);
