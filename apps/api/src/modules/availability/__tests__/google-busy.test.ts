import type { Server } from 'node:http';

import { Redis } from 'ioredis';
import { setupServer } from 'msw/node';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';

import { invalidateAvailability } from '@scheduler/cache';
import { createPrismaClient } from '@scheduler/db';
import type { Calendar, PrismaClient } from '@scheduler/db';
import { createGoogleCalendarProvider, tokenAad } from '@scheduler/integrations';
import { createGoogleMockState, googleHandlers } from '@scheduler/integrations/testing';
import type { GoogleMockState } from '@scheduler/integrations/testing';
import { fromIsoUtc } from '@scheduler/scheduling';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import {
  createBusyBlock,
  createCalendar,
  createCalendarConnection,
  createEventType,
  createOwner,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';

/** Sunday 2026-10-04 noon UTC; "tomorrow" is Monday the 5th. */
const NOW = fromIsoUtc('2026-10-04T12:00:00Z');
const DAY = 'from=2026-10-05&to=2026-10-05&tz=UTC';
const cipher = createTokenCipher(parseKeyring('1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=', 1));
const msw = setupServer();

let prisma: PrismaClient;
let redis: Redis;
let google: GoogleMockState;
let server: Server;
let ownerId: string;
let username: string;
let slug: string;
let calendar: Calendar;
let ip = 10;
const syncQueue = { name: 'calendar-sync' as const, add: vi.fn(() => Promise.resolve(undefined)) };

const slots = async () => {
  ip += 1;
  const res = await request(server)
    .get(`/api/v1/public/${username}/${slug}/slots?${DAY}`)
    .set('X-Forwarded-For', `203.0.113.${String(ip)}`);
  expect(res.status).toBe(200);
  return (res.body.data.days as { slots: { start: string }[] }[]).flatMap((d) =>
    d.slots.map((s) => s.start.slice(11, 16)),
  );
};

const at = (iso: string) => new Date(iso);

beforeAll(async () => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
  msw.listen({ onUnhandledRequest: 'bypass' });
  const app = appWith({
    env: testEnv(),
    prisma,
    redis,
    clock: fixedClock(NOW),
    tokenCipher: cipher,
    calendarProvider: createGoogleCalendarProvider({ sleep: () => Promise.resolve() }),
    calendarSyncQueue: syncQueue,
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
});

afterAll(async () => {
  server.close();
  msw.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  syncQueue.add.mockClear();
  google = createGoogleMockState({
    calendars: [
      {
        id: 'jane@example.com',
        summary: 'Jane',
        timeZone: 'UTC',
        accessRole: 'owner',
        primary: true,
      },
    ],
  });
  msw.resetHandlers(...googleHandlers(google));
  const { user } = await createOwner(prisma);
  ({ id: ownerId, username } = user);
  await createSchedule(prisma, ownerId, {
    isDefault: true,
    timeZone: 'UTC',
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  ({ slug } = await createEventType(prisma, ownerId, {
    durations: [30],
    defaultDuration: 30,
    settings: { minNoticeMin: 0, windowType: 'INDEFINITE', windowRollingDays: null },
  }));
  const id = '11111111-1111-4111-8111-111111111111';
  const connection = await createCalendarConnection(prisma, ownerId, {
    id,
    encryptedAccessToken: cipher.encrypt('ya29.access', tokenAad(id, 'access')),
    encryptedRefreshToken: cipher.encrypt('1//refresh', tokenAad(id, 'refresh')),
    accessTokenExpiresAt: new Date(NOW + 3_600_000),
  });
  calendar = await createCalendar(prisma, connection, {
    externalId: 'jane@example.com',
    isPrimary: true,
    checkConflicts: true,
    isDestination: true,
    lastSyncedAt: new Date(NOW - 60_000),
  });
});

describe('Google busy time in slots', () => {
  it('an imported busy event tomorrow 10:00–11:00 removes 10:00 and 10:30 only', async () => {
    await createBusyBlock(prisma, calendar.id, {
      startUtc: at('2026-10-05T10:00:00Z'),
      endUtc: at('2026-10-05T11:00:00Z'),
    });

    const times = await slots();

    expect(times).not.toContain('10:00');
    expect(times).not.toContain('10:30');
    expect(times).toEqual(expect.arrayContaining(['09:30', '11:00']));
  });

  it.each([
    ['a free (transparent) event, while ignoring free events', { transparency: 'transparent' }, {}],
    ['an all-day event, while ignoring all-day events', { isAllDay: true }, { ignoreAllDay: true }],
    ['a declined event, while ignoring declined events', { selfResponse: 'declined' }, {}],
    [
      'our own booking (counted by Phase 6 instead)',
      { bookingId: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10' },
      {},
    ],
  ])('does not block for %s', async (_label, block, toggles) => {
    await prisma.calendar.update({ where: { id: calendar.id }, data: toggles });
    await createBusyBlock(prisma, calendar.id, {
      startUtc: at('2026-10-05T10:00:00Z'),
      endUtc: at('2026-10-05T11:00:00Z'),
      ...block,
    });

    expect(await slots()).toContain('10:00');
  });

  it('blocks with free events when the toggle is off, and ignores calendars not checked', async () => {
    await createBusyBlock(prisma, calendar.id, {
      startUtc: at('2026-10-05T10:00:00Z'),
      endUtc: at('2026-10-05T11:00:00Z'),
      transparency: 'transparent',
    });
    await prisma.calendar.update({ where: { id: calendar.id }, data: { ignoreFree: false } });
    expect(await slots()).not.toContain('10:00');

    await prisma.calendar.update({ where: { id: calendar.id }, data: { checkConflicts: false } });
    // Written straight to the DB here; the PATCH endpoint bumps the cache version itself.
    await invalidateAvailability(redis, ownerId);
    expect(await slots()).toContain('10:00');
  });

  it('asks FreeBusy for a stale calendar, caches the answer and queues an import', async () => {
    await prisma.calendar.update({ where: { id: calendar.id }, data: { lastSyncedAt: null } });
    google.addEvent('jane@example.com', {
      id: 'e1',
      start: { dateTime: '2026-10-05T14:00:00Z' },
      end: { dateTime: '2026-10-05T15:00:00Z' },
    });

    const first = await slots();
    const freeBusyCalls = () => google.requests.filter((r) => r.path.endsWith('/freeBusy')).length;
    await slots();

    expect(first).not.toContain('14:00');
    expect(first).not.toContain('14:30');
    expect(first).toContain('15:00');
    expect(freeBusyCalls()).toBe(1);
    expect(syncQueue.add).toHaveBeenCalledWith(
      'full-import',
      { calendarId: calendar.id, reason: 'scheduled' },
      expect.anything(),
    );
  });

  it('falls back to the stored blocks when FreeBusy fails', async () => {
    await prisma.calendar.update({ where: { id: calendar.id }, data: { lastSyncedAt: null } });
    await createBusyBlock(prisma, calendar.id, {
      startUtc: at('2026-10-05T10:00:00Z'),
      endUtc: at('2026-10-05T11:00:00Z'),
    });
    google.fail({ method: 'POST', pathIncludes: '/freeBusy', status: 503, times: 5 });

    expect(await slots()).not.toContain('10:00');
  });

  it('skips connections that need reconnecting', async () => {
    await createBusyBlock(prisma, calendar.id, {
      startUtc: at('2026-10-05T10:00:00Z'),
      endUtc: at('2026-10-05T11:00:00Z'),
    });
    await prisma.calendarConnection.updateMany({
      data: { status: 'NEEDS_RECONNECT', lastError: 'invalid_grant', lastErrorAt: new Date(NOW) },
    });

    expect(await slots()).toContain('10:00');
  });
});
