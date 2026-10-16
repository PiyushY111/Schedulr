import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  createEventType,
  createHiddenEventType,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import { appWith, silentLogger, testEnv } from '../../../__tests__/helpers';
import { createEventTypeRepository } from '../event-types.repository';
import { createEventTypeService } from '../event-types.service';

/** Phase 11 (D1): hidden event types back one-off meetings and polls, and nothing else sees them. */

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const BASE = '/api/v1/event-types';

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let ip = 0;
const app = () => appWith({ env: testEnv(), prisma, redis });

const publicGet = (path: string) => {
  ip += 1;
  return request(app())
    .get(`/api/v1/public/${path}`)
    .set('X-Forwarded-For', `203.0.113.${String(ip)}`);
};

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
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, username: 'jane' }));
});

async function owner() {
  const client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  return client;
}

describe('createHiddenEventType', () => {
  it('creates an active HIDDEN, ONE_OFF event with its duration, place and default settings', async () => {
    const service = createEventTypeService(createEventTypeRepository(prisma, silentLogger));

    const { id } = await service.createHiddenEventType(ownerId, {
      title: 'Coffee with Priya',
      durationMin: 45,
      location: { kind: 'in_person', address: 'Blue Tokai, Indiranagar' },
    });

    const row = await prisma.eventType.findUniqueOrThrow({
      where: { id },
      include: { settings: true },
    });
    expect(row).toMatchObject({
      kind: 'ONE_OFF',
      visibility: 'HIDDEN',
      active: true,
      durations: [45],
      defaultDuration: 45,
      title: 'Coffee with Priya',
    });
    expect(row.slug).toMatch(/^hidden-[0-9a-f]{24}$/);
    expect(row.settings).not.toBeNull();
  });
});

describe('hidden event types stay out of sight', () => {
  it('never appear in GET /event-types, and are 404 by id', async () => {
    const listed = await createEventType(prisma, ownerId, { slug: 'intro' });
    const hidden = await createHiddenEventType(prisma, ownerId);
    const client = await owner();

    const list = await client.get(BASE);
    const byId = await client.get(`${BASE}/${hidden.id}`);

    expect(list.status).toBe(200);
    expect((list.body.data as { id: string }[]).map((event) => event.id)).toEqual([listed.id]);
    expect(byId.status).toBe(404);
  });

  it('do not take part in reordering', async () => {
    const first = await createEventType(prisma, ownerId);
    const second = await createEventType(prisma, ownerId);
    await createHiddenEventType(prisma, ownerId);
    const client = await owner();

    const res = await client.put(`${BASE}/order`, { ids: [second.id, first.id] });

    expect(res.status).toBe(200);
  });

  it('never appear on the public profile, and are not bookable or browsable by slug', async () => {
    await createEventType(prisma, ownerId, { slug: 'intro' });
    const hidden = await createHiddenEventType(prisma, ownerId);

    const profile = await publicGet('jane');
    const page = await publicGet(`jane/${hidden.slug}`);
    const slots = await publicGet(`jane/${hidden.slug}/slots?from=2026-10-05&to=2026-10-05&tz=UTC`);

    expect(profile.status).toBe(200);
    expect((profile.body.data.events as { slug: string }[]).map((event) => event.slug)).toEqual([
      'intro',
    ]);
    expect(page.status).toBe(404);
    expect(slots.status).toBe(404);
  });
});
