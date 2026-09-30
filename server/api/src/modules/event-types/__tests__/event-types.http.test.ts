import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  createEventType,
  createOwner,
  createSchedule,
  DEFAULT_EVENT_SETTINGS,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const MISSING = '00000000-0000-4000-8000-000000000000';
const BASE = '/api/v1/event-types';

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
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD, username: 'jane' }));
});

async function owner(): Promise<AuthClient> {
  const client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  return client;
}

const intro = { title: 'Intro', durations: [30], defaultDuration: 30 };

describe('POST /event-types', () => {
  it('creates with a derived slug, default settings, the next position and a booking URL', async () => {
    await createEventType(prisma, ownerId, { position: 4 });
    const client = await owner();

    const res = await client.post(BASE, {
      ...intro,
      title: 'Intro Call!',
      durations: [45, 15],
      defaultDuration: 15,
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      slug: 'intro-call',
      title: 'Intro Call!',
      description: null,
      durations: [15, 45],
      defaultDuration: 15,
      kind: 'ONE_ON_ONE',
      visibility: 'PUBLIC',
      color: '#2563eb',
      active: true,
      position: 5,
      bookingUrl: 'http://localhost:5173/jane/intro-call',
      settings: DEFAULT_EVENT_SETTINGS,
    });
  });

  it('answers 409 SLUG_TAKEN with a suggestion for a taken explicit slug', async () => {
    await createEventType(prisma, ownerId, { slug: 'intro' });
    const client = await owner();

    const res = await client.post(BASE, { ...intro, slug: 'intro' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'SLUG_TAKEN',
      details: { suggestion: 'intro-2' },
    });
  });

  it('auto-suffixes a derived slug that is taken', async () => {
    await createEventType(prisma, ownerId, { slug: 'intro' });
    await createEventType(prisma, ownerId, { slug: 'intro-2' });
    const client = await owner();

    const res = await client.post(BASE, intro);

    expect(res.body.data.slug).toBe('intro-3');
  });

  it('derives the same slug whatever the title case, so they collide and get suffixed', async () => {
    const client = await owner();

    const first = await client.post(BASE, { ...intro, title: 'INTRO' });
    const second = await client.post(BASE, { ...intro, title: 'intro' });

    expect([first.body.data.slug, second.body.data.slug]).toEqual(['intro', 'intro-2']);
  });

  it('frees the slug of a deleted event type', async () => {
    const client = await owner();
    const first = await client.post(BASE, { ...intro, slug: 'intro' });
    await client.delete(`${BASE}/${String(first.body.data.id)}`);

    const second = await client.post(BASE, { ...intro, slug: 'intro' });

    expect(second.status).toBe(201);
  });

  it('gives concurrent creates of one title distinct slugs', async () => {
    const client = await owner();

    const results = await Promise.all(Array.from({ length: 4 }, () => client.post(BASE, intro)));

    expect(results.map((res) => res.status)).toEqual([201, 201, 201, 201]);
    expect(new Set(results.map((res) => String(res.body.data.slug))).size).toBe(4);
  });

  it('rejects invalid input with field paths', async () => {
    const client = await owner();

    const res = await client.post(BASE, { ...intro, defaultDuration: 45 });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues[0]).toMatchObject({ path: ['defaultDuration'] });
  });
});

describe('reading', () => {
  it('lists live event types by position, then creation, without settings', async () => {
    const b = await createEventType(prisma, ownerId, { position: 1 });
    const a = await createEventType(prisma, ownerId, { position: 0 });
    const gone = await createEventType(prisma, ownerId, { position: 2, deletedAt: new Date() });
    const client = await owner();

    const res = await client.get(BASE);

    expect(res.body.data.map((item: { id: string }) => item.id)).toEqual([a.id, b.id]);
    expect(res.body.data[0]).not.toHaveProperty('settings');
    expect(res.body.data.map((item: { id: string }) => item.id)).not.toContain(gone.id);
  });

  it('reads one with its settings', async () => {
    const eventType = await createEventType(prisma, ownerId, { settings: { bufferAfterMin: 15 } });
    const client = await owner();

    const res = await client.get(`${BASE}/${eventType.id}`);

    expect(res.body.data).toMatchObject({
      id: eventType.id,
      settings: { ...DEFAULT_EVENT_SETTINGS, bufferAfterMin: 15 },
    });
  });
});

describe('PATCH /event-types/:id', () => {
  it('updates fields and the slug', async () => {
    const eventType = await createEventType(prisma, ownerId);
    const client = await owner();

    const res = await client.patch(`${BASE}/${eventType.id}`, {
      title: 'Deep dive',
      slug: 'deep-dive',
      description: 'Bring notes',
    });

    expect(res.body.data).toMatchObject({
      title: 'Deep dive',
      slug: 'deep-dive',
      description: 'Bring notes',
      bookingUrl: 'http://localhost:5173/jane/deep-dive',
    });
  });

  it('answers 409 SLUG_TAKEN when the new slug is taken', async () => {
    await createEventType(prisma, ownerId, { slug: 'intro' });
    const eventType = await createEventType(prisma, ownerId);
    const client = await owner();

    const res = await client.patch(`${BASE}/${eventType.id}`, { slug: 'intro' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'SLUG_TAKEN',
      details: { suggestion: 'intro-2' },
    });
  });

  it('keeps its own slug without a conflict', async () => {
    const eventType = await createEventType(prisma, ownerId, { slug: 'intro' });
    const client = await owner();

    const res = await client.patch(`${BASE}/${eventType.id}`, { slug: 'intro', title: 'Intro' });

    expect(res.status).toBe(200);
  });

  it('checks durations sent alone against the stored default', async () => {
    const eventType = await createEventType(prisma, ownerId, {
      durations: [30],
      defaultDuration: 30,
    });
    const client = await owner();

    const res = await client.patch(`${BASE}/${eventType.id}`, { durations: [15, 45] });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues[0]).toMatchObject({ path: ['defaultDuration'] });
  });

  it('accepts a new default that is one of the stored durations', async () => {
    const eventType = await createEventType(prisma, ownerId, {
      durations: [15, 30],
      defaultDuration: 30,
    });
    const client = await owner();

    const res = await client.patch(`${BASE}/${eventType.id}`, { defaultDuration: 15 });

    expect(res.body.data.defaultDuration).toBe(15);
  });

  it('toggles active', async () => {
    const eventType = await createEventType(prisma, ownerId);
    const client = await owner();

    const res = await client.patch(`${BASE}/${eventType.id}/active`, { active: false });

    expect(res.body.data.active).toBe(false);
  });
});

describe('POST /event-types/:id/duplicate', () => {
  it('copies the row and settings, inactive, at the end, with a copy slug and title', async () => {
    const schedule = await createSchedule(prisma, ownerId, { isDefault: true });
    const source = await createEventType(prisma, ownerId, {
      slug: 'intro',
      title: 'Intro',
      durations: [15, 30],
      defaultDuration: 15,
      color: '#ff0000',
      settings: { bufferBeforeMin: 10, scheduleId: schedule.id, allowGuests: true, maxGuests: 3 },
    });
    await createEventType(prisma, ownerId, { position: 7 });
    const client = await owner();

    const res = await client.post(`${BASE}/${source.id}/duplicate`);
    const original = await client.get(`${BASE}/${source.id}`);

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      title: 'Intro (copy)',
      slug: 'intro-copy',
      durations: [15, 30],
      defaultDuration: 15,
      color: '#ff0000',
      active: false,
      position: 8,
    });
    expect(res.body.data.id).not.toBe(source.id);
    expect(res.body.data.settings).toStrictEqual(original.body.data.settings);
  });

  it('numbers the copy of a copy', async () => {
    const client = await owner();
    const source = await createEventType(prisma, ownerId, { slug: 'intro', title: 'Intro' });
    const copy = await client.post(`${BASE}/${source.id}/duplicate`);

    const copyOfCopy = await client.post(`${BASE}/${String(copy.body.data.id)}/duplicate`);

    expect(copyOfCopy.body.data).toMatchObject({ slug: 'intro-copy-2', title: 'Intro (copy)' });
  });
});

describe('DELETE /event-types/:id', () => {
  it('soft-deletes: gone from the list, 404 afterwards, row kept', async () => {
    const eventType = await createEventType(prisma, ownerId);
    const client = await owner();

    const res = await client.delete(`${BASE}/${eventType.id}`);

    expect(res.status).toBe(204);
    expect((await client.get(BASE)).body.data).toEqual([]);
    expect((await client.get(`${BASE}/${eventType.id}`)).status).toBe(404);
    expect((await client.delete(`${BASE}/${eventType.id}`)).status).toBe(404);
    const row = await prisma.eventType.findUniqueOrThrow({ where: { id: eventType.id } });
    expect(row).toMatchObject({ active: false });
    expect(row.deletedAt).toBeInstanceOf(Date);
  });
});

describe('PUT /event-types/order', () => {
  async function three() {
    return Promise.all([0, 1, 2].map((position) => createEventType(prisma, ownerId, { position })));
  }

  it('reorders and lists in the new order', async () => {
    const [a, b, c] = await three();
    const client = await owner();

    const res = await client.put(`${BASE}/order`, { ids: [c?.id, a?.id, b?.id] });

    expect(res.status).toBe(200);
    expect(
      res.body.data.map((item: { id: string; position: number }) => [item.id, item.position]),
    ).toEqual([
      [c?.id, 0],
      [a?.id, 1],
      [b?.id, 2],
    ]);
    const list = await client.get(BASE);
    expect(list.body.data.map((item: { id: string }) => item.id)).toEqual([c?.id, a?.id, b?.id]);
  });

  it.each([
    ['a missing id', (ids: string[]) => ids.slice(0, 2)],
    ['an extra id', (ids: string[]) => [...ids, MISSING]],
    ['a duplicate id', (ids: string[]) => [ids[0] ?? '', ids[0] ?? '', ids[1] ?? '']],
    ['a deleted id', (ids: string[], deleted: string) => [...ids.slice(0, 2), deleted]],
  ])('answers 400 ORDER_MISMATCH for %s', async (_label, build) => {
    const items = await three();
    const deleted = await createEventType(prisma, ownerId, { deletedAt: new Date(), position: 9 });
    const client = await owner();

    const res = await client.put(`${BASE}/order`, {
      ids: build(
        items.map((item) => item.id),
        deleted.id,
      ),
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ORDER_MISMATCH');
  });

  it('accepts upper-case ids', async () => {
    const items = await three();
    const client = await owner();

    const res = await client.put(`${BASE}/order`, {
      ids: items.map((item) => item.id.toUpperCase()),
    });

    expect(res.status).toBe(200);
  });

  it('leaves a valid permutation after concurrent reorders', async () => {
    const items = await three();
    const ids = items.map((item) => item.id);
    const client = await owner();

    await Promise.all([
      client.put(`${BASE}/order`, { ids: [...ids].reverse() }),
      client.put(`${BASE}/order`, { ids }),
      client.put(`${BASE}/order`, { ids: [ids[1], ids[2], ids[0]] }),
    ]);

    const rows = await prisma.eventType.findMany({
      where: { ownerId },
      orderBy: { position: 'asc' },
    });
    expect(rows.map((row) => row.position)).toEqual([0, 1, 2]);
  });
});

describe('unknown and deleted ids', () => {
  it.each([
    ['GET', ''],
    ['PATCH', ''],
    ['PATCH', '/active'],
    ['POST', '/duplicate'],
    ['DELETE', ''],
  ])('%s …%s → 404 for a random id and for a deleted one', async (method, suffix) => {
    const deleted = await createEventType(prisma, ownerId, { deletedAt: new Date() });
    const client = await owner();
    const call = (id: string) => {
      const path = `${BASE}/${id}${suffix}`;
      if (method === 'GET') return client.get(path);
      if (method === 'DELETE') return client.delete(path);
      if (method === 'POST') return client.post(path);
      return client.patch(path, suffix === '/active' ? { active: true } : { title: 'x' });
    };

    expect((await call(MISSING)).status).toBe(404);
    expect((await call(deleted.id)).status).toBe(404);
    expect((await call('not-a-uuid')).status).toBe(404);
  });
});
