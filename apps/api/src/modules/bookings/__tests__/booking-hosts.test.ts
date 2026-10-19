import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  createBooking,
  createCoHost,
  createEventType,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { createSlotsRepository } from '../../availability/repository';
import { createBookingHostsRepository } from '../booking-hosts.repository';

/**
 * Phase 13 M1: a booking can have several hosts. Every per-host read (the bookings list, the
 * calendar, busy time for the slot engine and the booking transaction) goes through booking_hosts,
 * so a host who is not the organizer sees the meeting and is busy during it.
 */
const NOW = Date.parse('2026-10-01T09:00:00Z');
const env = testEnv();

let prisma: PrismaClient;
let redis: Redis;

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
});

/** The owner organizes a 10:00 meeting; the co-host is a second host on it. */
async function sharedMeeting() {
  const { user: owner } = await createOwner(prisma);
  const coHost = await createCoHost(prisma, owner.id);
  const eventType = await createEventType(prisma, owner.id);
  const booking = await createBooking(
    prisma,
    { hostId: owner.id, eventTypeId: eventType.id },
    { startUtc: new Date('2026-10-05T10:00:00Z'), title: 'Shared intro' },
  );
  await createBookingHostsRepository(prisma).addHosts(booking.id, [coHost.user.id]);
  return { owner, coHost, booking };
}

describe('booking hosts repository', () => {
  it('adds HOST rows that copy the booking time and status', async () => {
    const { booking, coHost } = await sharedMeeting();

    const rows = await prisma.bookingHost.findMany({
      where: { bookingId: booking.id },
      orderBy: { role: 'asc' },
    });

    expect(rows.map((row) => [row.role, row.active, row.startUtc])).toEqual([
      ['ORGANIZER', true, booking.startUtc],
      ['HOST', true, booking.startUtc],
    ]);
    expect(rows[1]?.userId).toBe(coHost.user.id);
  });
});

describe('reads through booking_hosts', () => {
  it('counts the shared meeting as busy time for the co-host (slot engine input)', async () => {
    const { coHost, booking } = await sharedMeeting();

    const busy = await createSlotsRepository(prisma).findActiveBookings(coHost.user.id, {
      start: Date.parse('2026-10-05T00:00:00Z'),
      end: Date.parse('2026-10-06T00:00:00Z'),
    });

    expect(busy.map((row) => row.id)).toEqual([booking.id]);
  });

  it('lists the shared meeting in the co-host bookings list and its detail', async () => {
    const { coHost, booking } = await sharedMeeting();
    const app = appWith({ env, prisma, redis, clock: fixedClock(NOW) });
    const client = await authClient(app, '198.51.100.31');
    await client.post('/api/v1/auth/login', {
      email: coHost.user.email,
      password: coHost.password,
    });

    const list = await client.get('/api/v1/bookings?tab=upcoming');
    const detail = await client.get(`/api/v1/bookings/${booking.uid}`);

    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(booking.uid);
    expect(detail.status).toBe(200);
  });

  it('shows the shared meeting on the co-host calendar', async () => {
    const { coHost, booking } = await sharedMeeting();
    const app = appWith({ env, prisma, redis, clock: fixedClock(NOW) });
    const client = await authClient(app, '198.51.100.32');
    await client.post('/api/v1/auth/login', {
      email: coHost.user.email,
      password: coHost.password,
    });

    const res = await client.get(
      '/api/v1/calendar?from=2026-10-05T00:00:00Z&to=2026-10-06T00:00:00Z',
    );

    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain(booking.uid);
  });

  it('never shows a booking to someone who is not one of its hosts', async () => {
    const { booking } = await sharedMeeting();
    const { user: stranger, password } = await createOwner(prisma);
    const app = appWith({ env, prisma, redis, clock: fixedClock(NOW) });
    const client = await authClient(app, '198.51.100.33');
    await client.post('/api/v1/auth/login', { email: stranger.email, password });

    expect((await client.get(`/api/v1/bookings/${booking.uid}`)).status).toBe(404);
    const busy = await createSlotsRepository(prisma).findActiveBookings(stranger.id, {
      start: Date.parse('2026-10-05T00:00:00Z'),
      end: Date.parse('2026-10-06T00:00:00Z'),
    });
    expect(busy).toEqual([]);
  });

  it('frees the co-host when the booking is cancelled', async () => {
    const { coHost, booking } = await sharedMeeting();
    await prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'CANCELLED', cancelledAt: new Date(NOW), cancelledBy: 'owner' },
    });

    const busy = await createSlotsRepository(prisma).findActiveBookings(coHost.user.id, {
      start: Date.parse('2026-10-05T00:00:00Z'),
      end: Date.parse('2026-10-06T00:00:00Z'),
    });

    expect(busy).toEqual([]);
  });
});
