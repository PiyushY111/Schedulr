import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  EVENT_SETTINGS_MATRIX,
  MATRIX_SCHEDULE_ID,
  VALID_EVENT_SETTINGS,
} from '@scheduler/shared/testing';
import {
  createEventType,
  createOwner,
  createSchedule,
  DEFAULT_EVENT_SETTINGS,
  EVENT_SETTINGS_ROUND_TRIP,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const MISSING = '00000000-0000-4000-8000-000000000000';

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let client: AuthClient;
let path: string;
const app = () => appWith({ env: testEnv(), prisma, redis });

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
  await prisma.eventType.deleteMany();
  await prisma.schedule.deleteMany();
  const eventType = await createEventType(prisma, ownerId);
  path = `/api/v1/event-types/${eventType.id}/settings`;
});

describe('GET /event-types/:id/settings', () => {
  it('returns the defaults for a new event type, every key present', async () => {
    const res = await client.get(path);

    expect(res.status).toBe(200);
    expect(res.body.data).toStrictEqual(DEFAULT_EVENT_SETTINGS);
  });

  it('answers 404 for a random or deleted event type', async () => {
    const deleted = await createEventType(prisma, ownerId, { deletedAt: new Date() });

    expect((await client.get(`/api/v1/event-types/${MISSING}/settings`)).status).toBe(404);
    expect((await client.get(`/api/v1/event-types/${deleted.id}/settings`)).status).toBe(404);
    expect(
      (await client.put(`/api/v1/event-types/${deleted.id}/settings`, DEFAULT_EVENT_SETTINGS))
        .status,
    ).toBe(404);
  });
});

describe('PUT /event-types/:id/settings round-trip', () => {
  it('has at least 15 fixtures', () => {
    expect(EVENT_SETTINGS_ROUND_TRIP.length).toBeGreaterThanOrEqual(15);
  });

  it.each(EVENT_SETTINGS_ROUND_TRIP)('round-trips %s', async (_name, input) => {
    const put = await client.put(path, input);
    const get = await client.get(path);

    expect(put.status).toBe(200);
    expect(put.body.data).toStrictEqual(input);
    expect(get.body.data).toStrictEqual(input);
  });

  it('round-trips a schedule of the owner', async () => {
    const schedule = await createSchedule(prisma, ownerId);
    const input = { ...DEFAULT_EVENT_SETTINGS, scheduleId: schedule.id };

    await client.put(path, input);

    expect((await client.get(path)).body.data).toStrictEqual(input);
  });
});

describe('PUT /event-types/:id/settings validation', () => {
  const invalid = EVENT_SETTINGS_MATRIX.filter((row) => !row.valid && row.path !== undefined);

  it.each(invalid)(
    'rejects $name at the same path as the schema',
    async ({ input, path: issuePath }) => {
      const res = await client.put(path, { ...VALID_EVENT_SETTINGS, ...input });

      expect(res.status).toBe(400);
      expect(res.body.error.details.body.issues[0].path).toEqual(issuePath);
    },
  );

  it.each([
    ['a random schedule', MISSING],
    ['the matrix schedule id (not in the database)', MATRIX_SCHEDULE_ID],
  ])('rejects %s on scheduleId', async (_label, scheduleId) => {
    const res = await client.put(path, { ...DEFAULT_EVENT_SETTINGS, scheduleId });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues).toEqual([
      { path: ['scheduleId'], message: 'Schedule not found' },
    ]);
  });

  it('rejects a RANGE that already ended', async () => {
    const res = await client.put(path, {
      ...DEFAULT_EVENT_SETTINGS,
      window: { type: 'RANGE', start: '2020-01-01', end: '2020-01-31' },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues[0].path).toEqual(['window', 'end']);
  });

  it('rejects notice longer than the window, on minNoticeMin', async () => {
    const res = await client.put(path, {
      ...DEFAULT_EVENT_SETTINGS,
      window: { type: 'ROLLING', days: 14, businessDays: false },
      minNoticeMin: 30 * 1440,
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues[0].path).toEqual(['minNoticeMin']);
  });
});

describe('deleting the referenced schedule', () => {
  it('sets scheduleId back to null (the default schedule applies)', async () => {
    await createSchedule(prisma, ownerId, { isDefault: true });
    const other = await createSchedule(prisma, ownerId, { name: 'Other' });
    await client.put(path, { ...DEFAULT_EVENT_SETTINGS, scheduleId: other.id });

    await client.delete(`/api/v1/schedules/${other.id}`);

    expect((await client.get(path)).body.data.scheduleId).toBeNull();
  });
});
