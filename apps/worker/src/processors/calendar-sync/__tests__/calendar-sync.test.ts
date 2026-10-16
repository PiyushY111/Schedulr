import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { availabilityVersionKey } from '@scheduler/cache';
import type { PrismaClient } from '@scheduler/db';
import {
  createGoogleCalendarProvider,
  createGoogleOAuthClient,
  ProviderRateLimitError,
  tokenAad,
} from '@scheduler/integrations';
import {
  createGoogleMockState,
  createGoogleOAuthMock,
  googleHandlers,
} from '@scheduler/integrations/testing';
import type { GoogleMockState, GoogleOAuthMock } from '@scheduler/integrations/testing';
import { fromIsoUtc } from '@scheduler/scheduling';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import {
  createBusyBlock,
  createCalendarConnection,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { getTestPrisma, getTestRedis, silentLogger } from '../../../__tests__/helpers';
import { createWorkerCalendarBackend } from '../../../calendar-backend';
import { fixedClock } from '../../../lib/clock';
import { providerBackoff } from '../../../worker-factory';
import { importWindow } from '../full-import';
import { createCalendarSyncProcessor } from '../processor';
import { createCalendarSyncRepository, deleteWindowQuery } from '../repository';
import { createSyncLock } from '../sync-lock';
import { createSyncStateRepository } from '../sync-state.repository';

const NOW = fromIsoUtc('2026-10-05T08:00:00Z');
const CLIENT_ID = 'worker-client';
const cipher = createTokenCipher(parseKeyring('1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=', 1));
const server = setupServer();

let prisma: PrismaClient;
let redis: Redis;
let oauthMock: GoogleOAuthMock;
let google: GoogleMockState;
let ownerId: string;
let connectionId: string;
const queue = { name: 'calendar-sync' as const, add: vi.fn(() => Promise.resolve(undefined)) };

const calendars = [
  {
    id: 'jane@example.com',
    summary: 'Jane',
    timeZone: 'Europe/London',
    accessRole: 'owner' as const,
    primary: true,
  },
  {
    id: 'team@group.calendar.google.com',
    summary: 'Team',
    timeZone: 'UTC',
    accessRole: 'reader' as const,
  },
];

function processor() {
  const repository = createCalendarSyncRepository(prisma, fixedClock(NOW));
  const backend = createWorkerCalendarBackend({
    env: { CALENDAR_PROVIDER: 'google', GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 's' },
    redis,
    clock: fixedClock(NOW),
    cipher,
    tokenStore: repository.tokenStore,
    provider: createGoogleCalendarProvider({ sleep: () => Promise.resolve() }),
    oauth: createGoogleOAuthClient({
      clientId: CLIENT_ID,
      clientSecret: 's',
      now: () => NOW,
      jwks: oauthMock.jwks,
    }),
  });
  return createCalendarSyncProcessor({
    repository,
    provider: backend.provider,
    tokens: backend.tokens,
    queue,
    redis,
    clock: fixedClock(NOW),
    importDays: 90,
    maxEvents: 10_000,
    syncState: createSyncStateRepository(prisma, fixedClock(NOW)),
    push: { enabled: false, webhookBaseUrl: undefined },
    lock: createSyncLock(redis),
    notify: () => Promise.resolve(),
  });
}

const run = (name: string, data: object) =>
  processor()({ name, data, id: 'job-1', opts: {} } as unknown as Job, {
    prisma,
    logger: silentLogger,
  });

beforeAll(async () => {
  prisma = getTestPrisma();
  redis = getTestRedis();
  oauthMock = await createGoogleOAuthMock({ clientId: CLIENT_ID, now: () => NOW });
  server.listen({ onUnhandledRequest: 'error' });
});

afterAll(async () => {
  server.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  queue.add.mockClear();
  google = createGoogleMockState({ calendars: [...calendars], pageSize: 1 });
  server.use(...googleHandlers(google), ...oauthMock.handlers);
  ({
    user: { id: ownerId },
  } = await createOwner(prisma));
  const id = '11111111-1111-4111-8111-111111111111';
  ({ id: connectionId } = await createCalendarConnection(prisma, ownerId, {
    id,
    encryptedAccessToken: cipher.encrypt('ya29.access', tokenAad(id, 'access')),
    encryptedRefreshToken: cipher.encrypt('1//refresh', tokenAad(id, 'refresh')),
    accessTokenExpiresAt: new Date(NOW + 3_600_000),
  }));
});

afterEach(() => {
  server.resetHandlers();
});

const calendarByExternal = (externalId: string) =>
  prisma.calendar.findFirstOrThrow({ where: { externalId } });

describe('sync-calendar-list', () => {
  it('creates the calendars; the primary blocks time and becomes the destination', async () => {
    const result = await run('sync-calendar-list', { connectionId });

    const primary = await calendarByExternal('jane@example.com');
    const team = await calendarByExternal('team@group.calendar.google.com');
    expect(result).toMatchObject({
      status: 'synced',
      created: 2,
      removed: 0,
      conflictCalendarIds: [primary.id],
    });
    expect(primary).toMatchObject({
      userId: ownerId,
      checkConflicts: true,
      isDestination: true,
      timeZone: 'Europe/London',
    });
    expect(team).toMatchObject({
      userId: ownerId,
      checkConflicts: false,
      isDestination: false,
      accessRole: 'reader',
    });
    expect(queue.add).toHaveBeenCalledWith(
      'full-import',
      { calendarId: primary.id, reason: 'initial' },
      expect.anything(),
    );
  });

  it('keeps the owner toggles on later syncs and drops calendars Google no longer lists', async () => {
    await run('sync-calendar-list', { connectionId });
    const team = await calendarByExternal('team@group.calendar.google.com');
    await prisma.calendar.update({
      where: { id: team.id },
      data: { checkConflicts: true, ignoreAllDay: true },
    });
    google.calendars = [
      { ...calendars[1], summary: 'Team (renamed)' } as (typeof google.calendars)[number],
    ];

    const before = Number(await redis.get(availabilityVersionKey(ownerId)));

    const result = await run('sync-calendar-list', { connectionId });

    expect(result).toMatchObject({ created: 0, removed: 1 });
    // The dropped primary blocked time: cached slots must be recomputed without it.
    expect(Number(await redis.get(availabilityVersionKey(ownerId)))).toBeGreaterThan(before);
    expect(await prisma.calendar.findUniqueOrThrow({ where: { id: team.id } })).toMatchObject({
      name: 'Team (renamed)',
      checkConflicts: true,
      ignoreAllDay: true,
    });
  });
});

describe('full-import', () => {
  async function primaryCalendar() {
    await run('sync-calendar-list', { connectionId });
    return calendarByExternal('jane@example.com');
  }

  const addEvent = (id: string, start: string, end: string) =>
    google.addEvent('jane@example.com', { id, start: { dateTime: start }, end: { dateTime: end } });

  it('pages through every event, stores the blocks and bumps availability', async () => {
    const calendar = await primaryCalendar();
    addEvent('e1', '2026-10-05T09:00:00Z', '2026-10-05T10:00:00Z');
    addEvent('e2', '2026-10-06T09:00:00Z', '2026-10-06T10:00:00Z');
    addEvent('e3', '2026-10-07T09:00:00Z', '2026-10-07T10:00:00Z');

    const result = await run('full-import', { calendarId: calendar.id, reason: 'initial' });

    expect(result).toEqual({ status: 'imported', events: 3 });
    const listCalls = google.requests.filter(
      (r) => r.path.endsWith('/events') && r.method === 'GET',
    );
    expect(listCalls).toHaveLength(3);
    expect(listCalls[0]?.query).toMatchObject({ singleEvents: 'true', showDeleted: 'true' });
    expect(
      (
        await prisma.busyBlock.findMany({
          where: { calendarId: calendar.id },
          orderBy: { startUtc: 'asc' },
        })
      ).map((b) => b.externalEventId),
    ).toEqual(['e1', 'e2', 'e3']);
    expect(await prisma.calendar.findUniqueOrThrow({ where: { id: calendar.id } })).toMatchObject({
      lastSyncedAt: new Date(NOW),
      syncToken: 'sync-jane@example.com',
      syncError: null,
    });
    expect(await redis.get(availabilityVersionKey(ownerId))).toBe('1');
  });

  it('replaces the window: a removed event is gone, blocks outside the window stay', async () => {
    const calendar = await primaryCalendar();
    addEvent('e1', '2026-10-05T09:00:00Z', '2026-10-05T10:00:00Z');
    addEvent('e2', '2026-10-06T09:00:00Z', '2026-10-06T10:00:00Z');
    const window = importWindow(NOW, 90);
    const old = await createBusyBlock(prisma, calendar.id, {
      startUtc: new Date(window.start - 86_400_000),
      endUtc: new Date(window.start - 82_800_000),
    });
    await run('full-import', { calendarId: calendar.id, reason: 'initial' });

    google.events.delete('e2');
    await run('full-import', { calendarId: calendar.id, reason: 'scheduled' });

    const ids = (await prisma.busyBlock.findMany({ where: { calendarId: calendar.id } }))
      .map((b) => b.externalEventId)
      .sort();
    expect(ids).toEqual(['e1', old.externalEventId].sort());
  });

  it('stops over the event cap and keeps the old blocks', async () => {
    const calendar = await primaryCalendar();
    addEvent('e1', '2026-10-05T09:00:00Z', '2026-10-05T10:00:00Z');
    addEvent('e2', '2026-10-06T09:00:00Z', '2026-10-06T10:00:00Z');
    const capped = createCalendarSyncProcessor({
      repository: createCalendarSyncRepository(prisma, fixedClock(NOW)),
      provider: createGoogleCalendarProvider({ sleep: () => Promise.resolve() }),
      tokens: createWorkerCalendarBackend({
        env: {
          CALENDAR_PROVIDER: 'google',
          GOOGLE_CLIENT_ID: CLIENT_ID,
          GOOGLE_CLIENT_SECRET: 's',
        },
        redis,
        clock: fixedClock(NOW),
        cipher,
        tokenStore: createCalendarSyncRepository(prisma, fixedClock(NOW)).tokenStore,
      }).tokens,
      queue,
      redis,
      clock: fixedClock(NOW),
      importDays: 90,
      maxEvents: 1,
      syncState: createSyncStateRepository(prisma, fixedClock(NOW)),
      push: { enabled: false, webhookBaseUrl: undefined },
      lock: createSyncLock(redis),
      notify: () => Promise.resolve(),
    });

    const result = await capped(
      {
        name: 'full-import',
        data: { calendarId: calendar.id, reason: 'manual' },
      } as unknown as Job,
      { prisma, logger: silentLogger },
    );

    expect(result).toEqual({ status: 'skipped', reason: 'too_many_events' });
    expect(await prisma.calendar.findUniqueOrThrow({ where: { id: calendar.id } })).toMatchObject({
      syncError: 'too_many_events',
    });
  });

  it('lets BullMQ retry a 429 no sooner than Retry-After', async () => {
    const calendar = await primaryCalendar();
    google.fail({
      method: 'GET',
      pathIncludes: '/events',
      status: 429,
      headers: { 'Retry-After': '30' },
    });

    const error = await run('full-import', { calendarId: calendar.id, reason: 'manual' }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(ProviderRateLimitError);
    expect(
      providerBackoff(
        1,
        'provider',
        error as Error,
        { opts: { backoff: { type: 'provider', delay: 1000 } } } as never,
      ),
    ).toBe(30_000);
    expect(
      providerBackoff(3, 'provider', new Error('x'), {
        opts: { backoff: { type: 'provider', delay: 1000 } },
      } as never),
    ).toBe(4_000);
  });

  it('stops without blaming the connection when Google credentials are missing', async () => {
    const calendar = await primaryCalendar();
    await prisma.calendarConnection.update({
      where: { id: connectionId },
      data: { accessTokenExpiresAt: new Date(NOW - 1) },
    });
    const repository = createCalendarSyncRepository(prisma, fixedClock(NOW));
    const unconfigured = createWorkerCalendarBackend({
      env: {
        CALENDAR_PROVIDER: 'google',
        GOOGLE_CLIENT_ID: undefined,
        GOOGLE_CLIENT_SECRET: undefined,
      },
      redis,
      clock: fixedClock(NOW),
      cipher,
      tokenStore: repository.tokenStore,
      provider: createGoogleCalendarProvider({ sleep: () => Promise.resolve() }),
    });
    const processor = createCalendarSyncProcessor({
      repository,
      provider: unconfigured.provider,
      tokens: unconfigured.tokens,
      queue,
      redis,
      clock: fixedClock(NOW),
      importDays: 90,
      maxEvents: 10_000,
      syncState: createSyncStateRepository(prisma, fixedClock(NOW)),
      push: { enabled: false, webhookBaseUrl: undefined },
      lock: createSyncLock(redis),
      notify: () => Promise.resolve(),
    });

    const error = await processor(
      {
        name: 'full-import',
        data: { calendarId: calendar.id, reason: 'scheduled' },
        id: 'j',
        opts: {},
      } as unknown as Job,
      { prisma, logger: silentLogger },
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(
      await prisma.calendarConnection.findUniqueOrThrow({ where: { id: connectionId } }),
    ).toMatchObject({ status: 'ACTIVE', lastError: null });
    expect(await prisma.calendar.findUniqueOrThrow({ where: { id: calendar.id } })).toMatchObject({
      syncError: 'not_configured',
    });
  });

  it('marks the connection NEEDS_RECONNECT on invalid_grant and does not retry', async () => {
    const calendar = await primaryCalendar();
    await prisma.calendarConnection.update({
      where: { id: connectionId },
      data: { accessTokenExpiresAt: new Date(NOW - 1) },
    });
    oauthMock.state.revokedRefreshTokens.add('1//refresh');

    const error = await run('full-import', { calendarId: calendar.id, reason: 'scheduled' }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(
      await prisma.calendarConnection.findUniqueOrThrow({ where: { id: connectionId } }),
    ).toMatchObject({ status: 'NEEDS_RECONNECT', lastError: 'invalid_grant' });
    expect(await prisma.calendar.findUniqueOrThrow({ where: { id: calendar.id } })).toMatchObject({
      syncError: 'needs_reconnect',
    });
    expect(await run('full-import', { calendarId: calendar.id, reason: 'scheduled' })).toEqual({
      status: 'skipped',
      reason: 'needs_reconnect',
    });
    oauthMock.state.revokedRefreshTokens.clear();
  });

  it('forgets a calendar that Google says is gone', async () => {
    const calendar = await primaryCalendar();
    google.calendars = [];
    google.fail({ method: 'GET', pathIncludes: '/events', status: 404 });
    const before = Number(await redis.get(availabilityVersionKey(ownerId)));

    expect(await run('full-import', { calendarId: calendar.id, reason: 'scheduled' })).toEqual({
      status: 'skipped',
      reason: 'calendar_gone',
    });
    expect(await prisma.calendar.count({ where: { id: calendar.id } })).toBe(0);
    expect(Number(await redis.get(availabilityVersionKey(ownerId)))).toBeGreaterThan(before);
  });

  it('clears the window with the GiST range index', async () => {
    const calendar = await primaryCalendar();

    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      return tx.$queryRaw<{ 'QUERY PLAN': string }[]>`EXPLAIN ${deleteWindowQuery(
        calendar.id,
        importWindow(NOW, 90),
      )}`;
    });

    expect(plan.map((row) => row['QUERY PLAN']).join('\n')).toContain('busy_blocks_calendar_range');
  });

  it('does nothing for a calendar or connection that no longer exists', async () => {
    expect(
      await run('full-import', {
        calendarId: '22222222-2222-4222-8222-222222222222',
        reason: 'scheduled',
      }),
    ).toEqual({ status: 'skipped', reason: 'calendar_gone' });
    expect(
      await run('sync-calendar-list', { connectionId: '22222222-2222-4222-8222-222222222222' }),
    ).toEqual({ status: 'skipped', reason: 'connection_gone' });
  });
});

describe('refresh-all', () => {
  it('queues an incremental sync only for unwatched conflict calendars on ACTIVE connections', async () => {
    await run('sync-calendar-list', { connectionId });
    const primary = await calendarByExternal('jane@example.com');
    const other = await createCalendarConnection(prisma, ownerId, {
      status: 'NEEDS_RECONNECT',
      lastError: 'invalid_grant',
      lastErrorAt: new Date(NOW),
    });
    await prisma.calendar.create({
      data: {
        connectionId: other.id,
        userId: ownerId,
        externalId: 'x@example.com',
        name: 'X',
        timeZone: 'UTC',
        accessRole: 'owner',
        checkConflicts: true,
      },
    });
    queue.add.mockClear();

    expect(await run('refresh-all', {})).toEqual({ enqueued: 1 });
    expect(queue.add).toHaveBeenCalledWith(
      'incremental',
      { calendarId: primary.id },
      expect.anything(),
    );
  });

  it('rejects an unknown job name', async () => {
    await expect(run('nope', {})).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
