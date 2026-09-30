import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  createCalendar,
  createCalendarConnection,
  createEventType,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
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
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD }));
});

async function owner(): Promise<AuthClient> {
  const client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  return client;
}

const intro = { title: 'Intro', durations: [30], defaultDuration: 30 };

describe('event type locations', () => {
  it.each([
    [{ kind: 'in_person', address: '221B Baker Street', notes: 'Ring twice' }],
    [{ kind: 'phone_host_calls' }],
    [{ kind: 'phone_invitee_calls', phoneNumber: '+442079460958' }],
    [{ kind: 'custom_link', url: 'https://zoom.us/j/123', label: 'Zoom' }],
    [{ kind: 'ask_invitee', prompt: 'Where should we meet?' }],
  ])('round-trips %j', async (location) => {
    const client = await owner();

    const created = await client.post(BASE, { ...intro, locations: [location] });
    const read = await client.get(`${BASE}/${String(created.body.data.id)}`);

    expect(created.status).toBe(201);
    expect(read.body.data.locations).toEqual([location]);
  });

  it('defaults to no location, and PATCH replaces the list', async () => {
    const client = await owner();
    const created = await client.post(BASE, intro);

    const patched = await client.patch(`${BASE}/${String(created.body.data.id)}`, {
      locations: [{ kind: 'phone_invitee_calls', phoneNumber: '+44 20 7946-0958' }],
    });

    expect(created.body.data.locations).toEqual([]);
    expect(patched.body.data.locations).toEqual([
      { kind: 'phone_invitee_calls', phoneNumber: '+442079460958' },
    ]);
  });

  it('rejects an http link with the field path', async () => {
    const client = await owner();

    const res = await client.post(BASE, {
      ...intro,
      locations: [{ kind: 'custom_link', url: 'http://zoom.us/j/1' }],
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues[0].path).toEqual(['locations', 0, 'url']);
  });

  it('refuses Google Meet without an ACTIVE connection holding the destination', async () => {
    const client = await owner();

    const res = await client.post(BASE, { ...intro, locations: [{ kind: 'google_meet' }] });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'GOOGLE_NOT_CONNECTED',
      details: { field: 'locations' },
    });
    const connection = await createCalendarConnection(prisma, ownerId, {
      status: 'NEEDS_RECONNECT',
      lastError: 'invalid_grant',
      lastErrorAt: new Date(),
    });
    await createCalendar(prisma, connection, { isDestination: true });
    expect(
      (await client.post(BASE, { ...intro, locations: [{ kind: 'google_meet' }] })).status,
    ).toBe(400);
  });

  it('keeps an existing Meet editable while the connection is broken, but refuses adding one', async () => {
    const event = await createEventType(prisma, ownerId, {
      ...intro,
      locations: [{ kind: 'google_meet' }],
    });
    const other = await createEventType(prisma, ownerId, { ...intro, locations: [] });
    const connection = await createCalendarConnection(prisma, ownerId, {
      status: 'NEEDS_RECONNECT',
      lastError: 'invalid_grant',
      lastErrorAt: new Date(),
    });
    await createCalendar(prisma, connection, { isDestination: true });
    const client = await owner();

    const kept = await client.patch(`${BASE}/${event.id}`, {
      locations: [{ kind: 'google_meet' }, { kind: 'phone_host_calls' }],
    });
    const added = await client.patch(`${BASE}/${other.id}`, {
      locations: [{ kind: 'google_meet' }],
    });

    expect(kept.status).toBe(200);
    expect(kept.body.data.locations).toEqual([
      { kind: 'google_meet' },
      { kind: 'phone_host_calls' },
    ]);
    expect(added.status).toBe(400);
    expect(added.body.error.code).toBe('GOOGLE_NOT_CONNECTED');
  });

  it('accepts Google Meet once connected, and duplicates keep the locations', async () => {
    const connection = await createCalendarConnection(prisma, ownerId);
    await createCalendar(prisma, connection, { isDestination: true });
    const client = await owner();

    const created = await client.post(BASE, {
      ...intro,
      locations: [{ kind: 'google_meet' }, { kind: 'phone_host_calls' }],
    });
    const copy = await client.post(`${BASE}/${String(created.body.data.id)}/duplicate`);

    expect(created.status).toBe(201);
    expect(copy.body.data.locations).toEqual([
      { kind: 'google_meet' },
      { kind: 'phone_host_calls' },
    ]);
  });

  it('keeps an existing Meet location when the connection breaks later', async () => {
    const eventType = await createEventType(prisma, ownerId, {
      locations: [{ kind: 'google_meet' }],
    });
    const client = await owner();

    const res = await client.patch(`${BASE}/${eventType.id}`, { title: 'Renamed' });

    expect(res.status).toBe(200);
    expect(res.body.data.locations).toEqual([{ kind: 'google_meet' }]);
  });
});
