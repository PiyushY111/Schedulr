import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  createBooking,
  createEventType,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

/** Phase 10 M2 over HTTP: save/validate/reset, resolution levels, preview isolation, auth. */
const EMAIL = 'templates@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const BASE = '/api/v1/notification-templates';

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let eventTypeId: string;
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
  ({ id: eventTypeId } = await createEventType(prisma, ownerId));
  client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await prisma.notificationTemplate.deleteMany();
  await prisma.emailMessage.deleteMany();
});

const content = { subject: 'Hi {{ invitee.first_name }}', body: 'See you, **{{ invitee.name }}**' };

describe('notification templates API', () => {
  it('saves a valid template exactly as written and lists it as the global override', async () => {
    const saved = await client.put(`${BASE}/BOOKING_CONFIRMED/INVITEE`, content);
    const overview = await client.get(BASE);

    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ ...content, eventTypeId: null });
    expect(overview.body.data.items[0]).toMatchObject({
      trigger: 'BOOKING_CONFIRMED',
      audience: 'INVITEE',
      global: content,
      eventOverrides: 0,
    });
  });

  it('answers 400 with positioned issues for an unknown variable', async () => {
    const res = await client.put(`${BASE}/FOLLOW_UP/INVITEE`, {
      subject: 'Hi',
      body: 'Reason: {{ booking.cancel_reason }}',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: {
        issues: [{ field: 'body', code: 'unknown_variable', line: 1, column: 9 }],
      },
    });
    expect(await prisma.notificationTemplate.count()).toBe(0);
  });

  it('updates in place on a second save (one row per level)', async () => {
    await client.put(`${BASE}/REMINDER/INVITEE`, content);
    await client.put(`${BASE}/REMINDER/INVITEE`, { ...content, subject: 'Soon!' });

    const rows = await prisma.notificationTemplate.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.subject).toBe('Soon!');
  });

  it('keeps global and event-specific levels apart, and reset removes only its level', async () => {
    await client.put(`${BASE}/BOOKING_CONFIRMED/INVITEE`, content);
    await client.put(`${BASE}/BOOKING_CONFIRMED/INVITEE?eventTypeId=${eventTypeId}`, {
      ...content,
      subject: 'Event wording',
    });

    const reset = await client.delete(
      `${BASE}/BOOKING_CONFIRMED/INVITEE?eventTypeId=${eventTypeId}`,
    );

    expect(reset.status).toBe(204);
    const rows = await prisma.notificationTemplate.findMany();
    expect(rows.map((row) => row.eventTypeId)).toEqual([null]);
  });

  it('refuses a slot that cannot be customized and an event type that is not the owner’s', async () => {
    const ownerFollowUp = await client.put(`${BASE}/FOLLOW_UP/OWNER`, content);
    const otherEvent = await client.put(
      `${BASE}/REMINDER/INVITEE?eventTypeId=00000000-0000-4000-8000-000000000000`,
      content,
    );

    expect(ownerFollowUp.status).toBe(400);
    expect(otherEvent.status).toBe(404);
  });

  it('previews with sample values and never creates an email message', async () => {
    const res = await client.post(`${BASE}/preview`, {
      trigger: 'BOOKING_CONFIRMED',
      audience: 'INVITEE',
      ...content,
    });

    expect(res.status).toBe(200);
    expect(res.body.data.rendered.subject).toBe('Hi Ann');
    expect(res.body.data.rendered.html).toContain('<strong>Ann Lee</strong>');
    expect(await prisma.emailMessage.count()).toBe(0);
  });

  it('previews with one of the owner’s bookings, and 404s for anyone else’s', async () => {
    const booking = await createBooking(prisma, { hostId: ownerId, eventTypeId });
    await prisma.attendee.create({
      data: { bookingId: booking.id, name: 'Sam Lee', email: 'sam@example.test' },
    });

    const mine = await client.post(`${BASE}/preview`, {
      trigger: 'BOOKING_CONFIRMED',
      audience: 'INVITEE',
      ...content,
      bookingUid: booking.uid,
    });
    const unknown = await client.post(`${BASE}/preview`, {
      trigger: 'BOOKING_CONFIRMED',
      audience: 'INVITEE',
      ...content,
      bookingUid: 'not-a-booking-of-this-owner',
    });

    expect(mine.body.data.rendered.subject).toBe('Hi Sam');
    expect(unknown.status).toBe(404);
  });

  it('returns the built-in wording and the variable list', async () => {
    const defaults = await client.get(`${BASE}/defaults/FOLLOW_UP/INVITEE`);
    const variables = await client.get(`${BASE}/variables/FOLLOW_UP`);

    expect(defaults.body.data.subject).toBe('How was {{ event.title }}?');
    expect(variables.body.data.map((v: { name: string }) => v.name)).toContain(
      'booking.feedback_url',
    );
  });

  it('needs a session', async () => {
    const anonymous = await authClient(app(), '203.0.113.99');

    expect((await anonymous.get(BASE)).status).toBe(401);
  });
});
