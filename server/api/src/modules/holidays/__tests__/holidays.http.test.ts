import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { availabilityVersionKey } from '@scheduler/cache';
import { createPrismaClient, fromIsoDate } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, createSchedule, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

/** Phase 9 M6 over HTTP: idempotent import, manual overrides kept, delete only what it wrote. */
const EMAIL = 'holidays@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const BASE = '/api/v1/holidays';
// Always in the future, so no holiday is skipped as past.
const YEAR = new Date().getUTCFullYear() + 1;
const REPUBLIC_DAY = `${String(YEAR)}-01-26`;

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let scheduleId: string;
let client: AuthClient;
const app = () => appWith({ env: testEnv(), prisma, redis });

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  await truncateAll(prisma);
  await flushTestRedis(redis);
  ({
    user: { id: ownerId },
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, timeZone: 'Asia/Kolkata' }));
  ({ id: scheduleId } = await createSchedule(prisma, ownerId, {
    isDefault: true,
    timeZone: 'Asia/Kolkata',
  }));
  client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await prisma.dateOverride.deleteMany();
  await prisma.user.update({ where: { id: ownerId }, data: { holidayCountry: null } });
  await redis.del(availabilityVersionKey(ownerId));
});

const holidayRows = () =>
  prisma.dateOverride.findMany({
    where: { scheduleId, source: 'HOLIDAY' },
    orderBy: { date: 'asc' },
  });

describe('holidays API', () => {
  it('lists countries with ISO codes', async () => {
    const res = await client.get(`${BASE}/countries`);

    expect(res.status).toBe(200);
    expect(res.body.data).toContainEqual({ code: 'IN', name: 'India' });
  });

  it('imports on the default schedule, idempotently, and remembers the country', async () => {
    const first = await client.post(`${BASE}/import`, { country: 'in', year: YEAR });
    const rowsAfterFirst = await holidayRows();
    const second = await client.post(`${BASE}/import`, { country: 'IN', year: YEAR });

    expect(first.status).toBe(200);
    expect(first.body.data.imported).toBeGreaterThan(0);
    expect(second.body.data).toEqual(first.body.data);
    expect(await holidayRows()).toHaveLength(rowsAfterFirst.length);
    expect(rowsAfterFirst).toContainEqual(
      expect.objectContaining({
        date: fromIsoDate(REPUBLIC_DAY),
        unavailable: true,
        holidayKey: `IN:${REPUBLIC_DAY}:republic-day`,
      }),
    );
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    expect(owner.holidayCountry).toBe('IN');
    expect(await redis.get(availabilityVersionKey(ownerId))).not.toBeNull();
  });

  it('keeps a manual override on a holiday date, and the preview says so', async () => {
    await prisma.dateOverride.create({
      data: {
        scheduleId,
        date: fromIsoDate(REPUBLIC_DAY),
        unavailable: false,
        ranges: [{ startMinute: 600, endMinute: 720 }],
      },
    });

    const imported = await client.post(`${BASE}/import`, { country: 'IN', year: YEAR });
    const preview = await client.get(`${BASE}/preview?country=IN&year=${String(YEAR)}`);

    expect(imported.body.data.skipped).toBe(1);
    const manual = await prisma.dateOverride.findFirstOrThrow({
      where: { scheduleId, date: fromIsoDate(REPUBLIC_DAY) },
    });
    expect(manual).toMatchObject({ source: 'MANUAL', unavailable: false, holidayKey: null });
    expect(preview.body.data).toContainEqual(
      expect.objectContaining({ date: REPUBLIC_DAY, imported: false, keptManual: true }),
    );
    expect(preview.body.data.filter((item: { imported: boolean }) => item.imported).length).toBe(
      imported.body.data.imported,
    );
  });

  it('imports only the chosen keys', async () => {
    const res = await client.post(`${BASE}/import`, {
      country: 'IN',
      year: YEAR,
      keys: [`${REPUBLIC_DAY}:republic-day`],
    });

    expect(res.body.data).toEqual({ imported: 1, skipped: 0 });
    expect(await holidayRows()).toHaveLength(1);
  });

  it('deletes only the holiday rows of that country and year, then forgets the country', async () => {
    await client.post(`${BASE}/import`, { country: 'IN', year: YEAR });
    await prisma.dateOverride.create({
      data: { scheduleId, date: fromIsoDate(`${String(YEAR)}-05-05`), unavailable: true },
    });

    const res = await client.delete(`${BASE}?country=IN&year=${String(YEAR)}`);

    expect(res.status).toBe(200);
    expect(res.body.data.deleted).toBeGreaterThan(0);
    expect(await holidayRows()).toEqual([]);
    expect(await prisma.dateOverride.count({ where: { scheduleId } })).toBe(1);
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    expect(owner.holidayCountry).toBeNull();
  });

  it('refuses an unknown country (400) and a schedule that is not the owner’s (404)', async () => {
    const country = await client.post(`${BASE}/import`, { country: 'ZZ', year: YEAR });
    const schedule = await client.post(`${BASE}/import`, {
      country: 'IN',
      year: YEAR,
      scheduleId: '00000000-0000-4000-8000-000000000000',
    });

    expect(country.status).toBe(400);
    expect(schedule.status).toBe(404);
  });
});
