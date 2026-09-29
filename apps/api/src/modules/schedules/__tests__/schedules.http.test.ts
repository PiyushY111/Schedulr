import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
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

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const MISSING = '00000000-0000-4000-8000-000000000000';

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
const app = () => appWith({ env: testEnv(), prisma, redis });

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
  ({
    user: { id: ownerId },
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, timeZone: 'Asia/Kolkata' }));
});

async function owner(): Promise<AuthClient> {
  const client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  return client;
}

const rule = (weekday: number, startMinute: number, endMinute: number) => ({
  weekday,
  startMinute,
  endMinute,
});

describe('default schedule on signup', () => {
  it('gives a new owner one default schedule with 5 rules, in their time zone', async () => {
    await truncateAll(prisma);
    const client = await authClient(app());

    await client.post('/api/v1/auth/signup', {
      email: EMAIL,
      password: PASSWORD,
      name: 'Jane',
      username: 'jane',
      timeZone: 'Europe/Berlin',
    });

    const list = await client.get('/api/v1/schedules');
    expect(list.body.data).toEqual([
      expect.objectContaining({
        name: 'Working hours',
        timeZone: 'Europe/Berlin',
        isDefault: true,
        ruleCount: 5,
      }),
    ]);
  });
});

describe('schedules CRUD', () => {
  it('makes the first schedule the default, later ones not', async () => {
    const client = await owner();

    const first = await client.post('/api/v1/schedules', {
      name: 'Weekdays',
      timeZone: 'Asia/Kolkata',
    });
    const second = await client.post('/api/v1/schedules', { name: 'Evenings', timeZone: 'UTC' });

    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ name: 'Weekdays', isDefault: true });
    expect(second.body.data).toMatchObject({ name: 'Evenings', isDefault: false });
  });

  it('lists schedules with rule counts and how many event types use each', async () => {
    const main = await createSchedule(prisma, ownerId, {
      isDefault: true,
      rules: [rule(1, 540, 600), rule(2, 540, 600)],
    });
    const other = await createSchedule(prisma, ownerId, { name: 'Other' });
    await createEventType(prisma, ownerId); // no schedule → uses the default
    await createEventType(prisma, ownerId, { settings: { scheduleId: other.id } });
    const deleted = await createEventType(prisma, ownerId, { settings: { scheduleId: other.id } });
    await prisma.eventType.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } });
    const client = await owner();

    const res = await client.get('/api/v1/schedules');

    const byId = Object.fromEntries(
      (res.body.data as { id: string }[]).map((item) => [item.id, item]),
    );
    expect(byId[main.id]).toMatchObject({ isDefault: true, ruleCount: 2, usedBy: 1 });
    expect(byId[other.id]).toMatchObject({ isDefault: false, ruleCount: 0, usedBy: 1 });
  });

  it('reads one schedule with its rules, sorted', async () => {
    const schedule = await createSchedule(prisma, ownerId, {
      rules: [rule(3, 600, 700), rule(1, 540, 600)],
    });
    const client = await owner();

    const res = await client.get(`/api/v1/schedules/${schedule.id}`);

    expect(res.body.data).toMatchObject({
      id: schedule.id,
      rules: [rule(1, 540, 600), rule(3, 600, 700)],
    });
  });

  it('renames and re-zones, keeping wall-clock rules as they are', async () => {
    const schedule = await createSchedule(prisma, ownerId, { rules: [rule(1, 540, 1020)] });
    const client = await owner();

    const res = await client.patch(`/api/v1/schedules/${schedule.id}`, {
      name: 'Office',
      timeZone: 'America/New_York',
    });

    expect(res.body.data).toMatchObject({ name: 'Office', timeZone: 'America/New_York' });
    const read = await client.get(`/api/v1/schedules/${schedule.id}`);
    expect(read.body.data.rules).toEqual([rule(1, 540, 1020)]);
  });

  it('copies rules from another schedule', async () => {
    const source = await createSchedule(prisma, ownerId, {
      isDefault: true,
      rules: [rule(1, 540, 720), rule(5, 600, 660)],
    });
    const client = await owner();

    const res = await client.post('/api/v1/schedules', {
      name: 'Copy',
      timeZone: 'UTC',
      copyFromId: source.id,
    });
    const read = await client.get(`/api/v1/schedules/${String(res.body.data.id)}`);

    expect(read.body.data.rules).toEqual([rule(1, 540, 720), rule(5, 600, 660)]);
  });

  it('answers 404 for a copy source that does not exist', async () => {
    const client = await owner();

    const res = await client.post('/api/v1/schedules', {
      name: 'Copy',
      timeZone: 'UTC',
      copyFromId: MISSING,
    });

    expect(res.status).toBe(404);
  });

  it.each([
    ['GET', `/api/v1/schedules/${MISSING}`],
    ['PATCH', `/api/v1/schedules/${MISSING}`],
    ['PUT', `/api/v1/schedules/${MISSING}/rules`],
    ['POST', `/api/v1/schedules/${MISSING}/default`],
    ['DELETE', `/api/v1/schedules/${MISSING}`],
    ['GET', '/api/v1/schedules/not-a-uuid'],
  ])('%s %s → 404 for an unknown id', async (method, path) => {
    const client = await owner();

    const res =
      method === 'GET'
        ? await client.get(path)
        : method === 'PATCH'
          ? await client.patch(path, { name: 'x' })
          : method === 'DELETE'
            ? await client.delete(path)
            : method === 'PUT'
              ? await client.put(path, { rules: [] })
              : await client.post(path);

    expect(res.status).toBe(404);
  });
});

describe('PUT /schedules/:id/rules', () => {
  it('replaces the rules and answers them normalised (sorted, adjacent merged)', async () => {
    const schedule = await createSchedule(prisma, ownerId, { rules: [rule(2, 60, 120)] });
    const client = await owner();

    const res = await client.put(`/api/v1/schedules/${schedule.id}/rules`, {
      rules: [rule(1, 780, 1020), rule(1, 540, 720), rule(1, 720, 780), rule(3, 540, 600)],
    });

    expect(res.status).toBe(200);
    expect(res.body.data.rules).toEqual([rule(1, 540, 1020), rule(3, 540, 600)]);
    const read = await client.get(`/api/v1/schedules/${schedule.id}`);
    expect(read.body.data.rules).toEqual(res.body.data.rules);
  });

  it('keeps Monday 09:00–12:00 and 13:00–17:00 as two ranges', async () => {
    const schedule = await createSchedule(prisma, ownerId);
    const client = await owner();

    await client.put(`/api/v1/schedules/${schedule.id}/rules`, {
      rules: [rule(1, 540, 720), rule(1, 780, 1020)],
    });

    const read = await client.get(`/api/v1/schedules/${schedule.id}`);
    expect(read.body.data.rules).toEqual([rule(1, 540, 720), rule(1, 780, 1020)]);
  });

  it('rejects an overlap with details and leaves the previous rules intact', async () => {
    const schedule = await createSchedule(prisma, ownerId, { rules: [rule(2, 60, 120)] });
    const client = await owner();

    const res = await client.put(`/api/v1/schedules/${schedule.id}/rules`, {
      rules: [rule(1, 540, 600), rule(3, 540, 600), rule(1, 570, 630)],
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues[0]).toMatchObject({ path: ['rules', 2] });
    const read = await client.get(`/api/v1/schedules/${schedule.id}`);
    expect(read.body.data.rules).toEqual([rule(2, 60, 120)]);
  });

  it('never merges two concurrent replaces: one full rule set wins', async () => {
    const schedule = await createSchedule(prisma, ownerId);
    const client = await owner();
    const mornings = [rule(1, 540, 720), rule(2, 540, 720)];
    const afternoons = [rule(1, 780, 1020), rule(3, 780, 1020)];

    const results = await Promise.all([
      client.put(`/api/v1/schedules/${schedule.id}/rules`, { rules: mornings }),
      client.put(`/api/v1/schedules/${schedule.id}/rules`, { rules: afternoons }),
    ]);

    expect(results.map((res) => res.status)).toEqual([200, 200]);
    const read = await client.get(`/api/v1/schedules/${schedule.id}`);
    expect([mornings, afternoons]).toContainEqual(read.body.data.rules);
  });

  it('clears all rules with an empty list', async () => {
    const schedule = await createSchedule(prisma, ownerId, { rules: [rule(2, 60, 120)] });
    const client = await owner();

    const res = await client.put(`/api/v1/schedules/${schedule.id}/rules`, { rules: [] });

    expect(res.body.data.rules).toEqual([]);
  });
});

describe('default switching and deletion', () => {
  it('switches the default, keeping exactly one', async () => {
    const a = await createSchedule(prisma, ownerId, { isDefault: true });
    const b = await createSchedule(prisma, ownerId, { name: 'B' });
    const client = await owner();

    const res = await client.post(`/api/v1/schedules/${b.id}/default`);

    expect(res.body.data).toMatchObject({ id: b.id, isDefault: true });
    expect((await prisma.schedule.findUniqueOrThrow({ where: { id: a.id } })).isDefault).toBe(
      false,
    );
  });

  it('has exactly one default after 10 concurrent set-default calls', async () => {
    await createSchedule(prisma, ownerId, { isDefault: true });
    const others = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        createSchedule(prisma, ownerId, { name: `S${String(i)}` }),
      ),
    );
    const client = await owner();

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        client.post(`/api/v1/schedules/${others[i % 5]?.id ?? ''}/default`),
      ),
    );

    expect(results.every((res) => res.status === 200)).toBe(true);
    expect(await prisma.schedule.count({ where: { ownerId, isDefault: true } })).toBe(1);
  });

  it('refuses to delete the default schedule (409 SCHEDULE_IS_DEFAULT)', async () => {
    const main = await createSchedule(prisma, ownerId, { isDefault: true });
    const client = await owner();

    const res = await client.delete(`/api/v1/schedules/${main.id}`);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SCHEDULE_IS_DEFAULT');
  });

  it('deletes another schedule; event types using it fall back to the default', async () => {
    await createSchedule(prisma, ownerId, { isDefault: true });
    const other = await createSchedule(prisma, ownerId, { name: 'Other' });
    const eventType = await createEventType(prisma, ownerId, {
      settings: { scheduleId: other.id },
    });
    const client = await owner();

    const res = await client.delete(`/api/v1/schedules/${other.id}`);

    expect(res.status).toBe(204);
    const settings = await prisma.eventTypeSettings.findUniqueOrThrow({
      where: { eventTypeId: eventType.id },
    });
    expect(settings.scheduleId).toBeNull();
  });
});
