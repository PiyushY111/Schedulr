import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import ICAL from 'ical.js';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';

const NOW = fromIsoUtc('2026-10-01T12:00:00Z');

let prisma: PrismaClient;
let redis: Redis;
let server: Server;
let icsUrl = '';
let uid = '';

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  server = appWith({ env: testEnv(), prisma, redis, clock: fixedClock(NOW) }).listen(
    0,
    '127.0.0.1',
  );
  await new Promise<void>((resolve) => server.once('listening', resolve));
});

afterAll(async () => {
  server.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  const { user } = await createOwner(prisma, { name: 'Piyush' });
  await createSchedule(prisma, user.id, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  const event = await createEventType(prisma, user.id, {
    title: 'Intro',
    locations: [{ kind: 'in_person', address: '221B Baker Street' }],
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  });
  const res = await request(server)
    .post(`/api/v1/public/bookings/${user.username}/${event.slug}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      startUtc: '2026-10-05T10:00:00Z',
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      form: { name: 'Alice', email: 'alice@example.com' },
    });
  ({ uid, icsUrl } = res.body.data as { uid: string; icsUrl: string });
});

const get = (url: string) => request(server).get(new URL(url).pathname + new URL(url).search);

describe('GET /public/bookings/:uid/ics', () => {
  it('downloads a calendar file for the booking', async () => {
    const res = await get(icsUrl);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="meeting.ics"');
    expect(res.headers['cache-control']).toBe('no-store');
    const event = new ICAL.Event(
      new ICAL.Component(ICAL.parse(res.text)).getFirstSubcomponent('vevent') ?? undefined,
    );
    expect(event.uid).toBe(`${uid}@localhost`);
    expect(event.summary).toBe('Intro — Alice & Piyush');
    expect(event.location).toBe('221B Baker Street');
    expect(event.startDate.toJSDate().toISOString()).toBe('2026-10-05T10:00:00.000Z');
  });

  it('answers the same 404 for a wrong, missing, expired or other booking’s token', async () => {
    const other = new URL(icsUrl);
    const wrong = `${other.origin}${other.pathname}?token=${'x'.repeat(43)}`;
    const missing = `${other.origin}${other.pathname}`;
    const otherUid = `${other.origin}/api/v1/public/bookings/${'A'.repeat(22)}/ics${other.search}`;
    await prisma.bookingToken.updateMany({ data: {} });

    const responses = await Promise.all([get(wrong), get(missing), get(otherUid)]);
    await prisma.bookingToken.updateMany({
      where: { purpose: 'ICS' },
      data: { expiresAt: new Date(NOW - 1) },
    });
    responses.push(await get(icsUrl));

    for (const res of responses) {
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Not found' });
    }
  });
});
