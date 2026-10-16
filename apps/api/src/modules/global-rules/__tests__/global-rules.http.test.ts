import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { availabilityVersionKey } from '@scheduler/cache';
import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, flushTestRedis, truncateAll } from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

/** Phase 9 M4 over HTTP: CRUD round-trip, singleton conflicts, immutable type, auth. */
const EMAIL = 'rules@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const BASE = '/api/v1/global-rules';

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let client: AuthClient;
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
  await prisma.globalRule.deleteMany();
  await redis.del(availabilityVersionKey(ownerId));
});

const RULES = [
  { type: 'MAX_MEETINGS_PER_DAY', config: { limit: 4 } },
  { type: 'MAX_MEETINGS_PER_WEEK', config: { limit: 15 } },
  { type: 'MAX_MEETING_HOURS_PER_DAY', config: { minutes: 360 } },
  { type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [3] } },
  {
    type: 'FOCUS_BLOCK',
    config: { weekdays: [1, 2], startMinute: 540, endMinute: 660, label: 'Deep work' },
  },
  { type: 'MIN_GAP', config: { minutes: 15 } },
] as const;

describe('global rules API', () => {
  it('round-trips every rule type with an identical config', async () => {
    for (const [position, rule] of RULES.entries()) {
      const created = await client.post(BASE, { ...rule, position });
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ ...rule, active: true, position });
    }

    const listed = await client.get(BASE);

    expect(listed.status).toBe(200);
    expect(
      listed.body.data.map(({ type, config }: { type: string; config: unknown }) => ({
        type,
        config,
      })),
    ).toEqual(RULES);
  });

  it('refuses a second rule of a singleton type with 409, but allows two focus blocks', async () => {
    const first = await client.post(BASE, RULES[0]);
    const second = await client.post(BASE, { type: 'MAX_MEETINGS_PER_DAY', config: { limit: 2 } });
    const focus = await client.post(BASE, RULES[4]);
    const otherFocus = await client.post(BASE, {
      type: 'FOCUS_BLOCK',
      config: { weekdays: [4], startMinute: 840, endMinute: 900 },
    });

    expect([first.status, focus.status]).toEqual([201, 201]);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('CONFLICT');
    expect(otherFocus.status).toBe(201);
  });

  it('rejects invalid configs and unknown types with 400', async () => {
    const badLimit = await client.post(BASE, {
      type: 'MAX_MEETINGS_PER_DAY',
      config: { limit: 0 },
    });
    const unknown = await client.post(BASE, { type: 'NO_FRIDAYS', config: {} });

    expect(badLimit.status).toBe(400);
    expect(unknown.status).toBe(400);
  });

  it('patches config and active, refuses a type change, deletes', async () => {
    const created = await client.post(BASE, RULES[0]);
    const id = String(created.body.data.id);

    const patched = await client.patch(`${BASE}/${id}`, { config: { limit: 2 }, active: false });
    const typeChange = await client.patch(`${BASE}/${id}`, { type: 'MIN_GAP' });
    const wrongShape = await client.patch(`${BASE}/${id}`, { config: { minutes: 30 } });
    const removed = await client.delete(`${BASE}/${id}`);
    const again = await client.delete(`${BASE}/${id}`);

    expect(patched.status).toBe(200);
    expect(patched.body.data).toMatchObject({ config: { limit: 2 }, active: false });
    expect(typeChange.status).toBe(400);
    expect(wrongShape.status).toBe(400);
    expect(removed.status).toBe(204);
    expect(again.status).toBe(404);
  });

  it('bumps the availability version on every mutation', async () => {
    const created = await client.post(BASE, RULES[5]);
    await client.patch(`${BASE}/${String(created.body.data.id)}`, { active: false });
    await client.delete(`${BASE}/${String(created.body.data.id)}`);

    expect(await redis.get(availabilityVersionKey(ownerId))).toBe('3');
  });

  it('previews a rule without saving it', async () => {
    const res = await client.post(`${BASE}/preview`, RULES[3]);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ eventTypeId: null, removed: 0, days: [] });
    expect(await prisma.globalRule.count()).toBe(0);
  });

  it('is 401 anonymously', async () => {
    await request(app()).get(BASE).expect(401);
  });
});
