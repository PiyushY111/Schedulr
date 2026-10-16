import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import {
  createBooking,
  createCalendar,
  createCalendarConnection,
  createEventType,
  createOwner,
  truncateAll,
} from '@scheduler/testing';

import { getTestPrisma } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { createCalendarSyncRepository } from '../repository';
import { createSyncStateRepository } from '../sync-state.repository';

/** Phase 9 M0 against real Postgres: watch channels, sync state, needs-attention flags. */
const NOW = Date.UTC(2026, 9, 4, 12);
let prisma: PrismaClient;
let userId: string;
let calendarId: string;

beforeAll(() => {
  prisma = getTestPrisma();
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  ({
    user: { id: userId },
  } = await createOwner(prisma));
  const connection = await createCalendarConnection(prisma, userId);
  ({ id: calendarId } = await createCalendar(prisma, connection));
});

const repository = () => createSyncStateRepository(prisma, fixedClock(NOW));
const watch = (expiresAt: number) => ({
  channelId: randomUUID(),
  resourceId: 'resource-1',
  tokenHash: 'a'.repeat(64),
  expiresAt,
});

describe('watch channels', () => {
  it('lists channels expiring before a time, and forgets cleared ones', async () => {
    const sync = repository();
    await sync.setWatch(calendarId, watch(NOW + 3_600_000));

    expect(await sync.watchesExpiringBefore(NOW + 7_200_000, 10)).toEqual([
      expect.objectContaining({ calendarId, userId, resourceId: 'resource-1' }),
    ]);
    expect(await sync.watchesExpiringBefore(NOW, 10)).toEqual([]);

    await sync.clearWatch(calendarId);
    expect(await sync.watchesExpiringBefore(NOW + 7_200_000, 10)).toEqual([]);
  });

  it('records notifications in order and ignores stale ones', async () => {
    const sync = repository();

    expect(await sync.recordNotification(calendarId, 5n)).toBe(true);
    expect(await sync.recordNotification(calendarId, 3n)).toBe(false);
    expect(await sync.recordNotification(calendarId, 6n)).toBe(true);

    const row = await prisma.calendar.findUniqueOrThrow({ where: { id: calendarId } });
    expect(row.lastMessageNumber).toBe(6n);
    expect(row.lastNotificationAt?.getTime()).toBe(NOW);
  });
});

describe('sync status', () => {
  it('drops the sync token while resyncing and restores OK after an incremental pass', async () => {
    const sync = repository();
    await sync.saveIncremental(calendarId, 'token-1');

    await sync.setSyncStatus(calendarId, 'RESYNCING');
    let row = await prisma.calendar.findUniqueOrThrow({ where: { id: calendarId } });
    expect(row).toMatchObject({ syncStatus: 'RESYNCING', syncToken: null });

    await sync.saveIncremental(calendarId, 'token-2');
    row = await prisma.calendar.findUniqueOrThrow({ where: { id: calendarId } });
    expect(row).toMatchObject({ syncStatus: 'OK', syncToken: 'token-2', syncError: null });
  });

  it('keeps the error text only for ERROR', async () => {
    const sync = repository();

    await sync.setSyncStatus(calendarId, 'ERROR', 'Google said 403');

    const row = await prisma.calendar.findUniqueOrThrow({ where: { id: calendarId } });
    expect(row).toMatchObject({ syncStatus: 'ERROR', syncError: 'Google said 403' });
  });
});

describe('needs attention', () => {
  it('flags an active booking and clears all three fields together', async () => {
    const event = await createEventType(prisma, userId);
    const booking = await createBooking(prisma, { hostId: userId, eventTypeId: event.id });
    const sync = repository();

    const flagged = await sync.markNeedsAttention(booking.id, 'GOOGLE_EVENT_MOVED', {
      googleStartUtc: '2026-10-05T11:00:00.000Z',
      googleEndUtc: '2026-10-05T11:30:00.000Z',
    });
    expect(flagged).toBe(true);
    let row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(row.needsAttention).toBe('GOOGLE_EVENT_MOVED');
    expect(row.needsAttentionAt?.getTime()).toBe(NOW);

    await sync.clearNeedsAttention(booking.id);
    row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(row).toMatchObject({
      needsAttention: null,
      needsAttentionAt: null,
      needsAttentionDetail: null,
    });
  });

  it('does not flag a cancelled booking', async () => {
    const event = await createEventType(prisma, userId);
    const booking = await createBooking(
      prisma,
      { hostId: userId, eventTypeId: event.id },
      { status: 'CANCELLED', cancelledAt: new Date(NOW), cancelledBy: 'owner' },
    );

    expect(
      await repository().markNeedsAttention(booking.id, 'GOOGLE_EVENT_DELETED', {
        googleStartUtc: null,
        googleEndUtc: null,
      }),
    ).toBe(false);
  });

  it('refuses a flag without a timestamp (database check)', async () => {
    const event = await createEventType(prisma, userId);
    const booking = await createBooking(prisma, { hostId: userId, eventTypeId: event.id });

    await expect(
      prisma.booking.update({
        where: { id: booking.id },
        data: { needsAttention: 'GOOGLE_EVENT_MOVED' },
      }),
    ).rejects.toThrow(/bookings_needs_attention_shape/);
  });
});

describe('incremental sync writes (M2)', () => {
  const busy = (id: string, startIso: string, endIso: string) => ({
    externalEventId: id,
    start: Date.parse(startIso),
    end: Date.parse(endIso),
    transparency: 'opaque' as const,
    isAllDay: false,
    selfResponse: null,
    bookingId: null,
    blockId: null,
  });
  const window = { start: Date.UTC(2026, 9, 3), end: Date.UTC(2027, 0, 2) };

  it('upserts and deletes by event id in one transaction, idempotently', async () => {
    const calendars = createCalendarSyncRepository(prisma, fixedClock(NOW));
    const a = busy('a', '2026-10-05T10:00:00Z', '2026-10-05T11:00:00Z');
    const b = busy('b', '2026-10-06T10:00:00Z', '2026-10-06T11:00:00Z');
    await calendars.applyBusyChanges(calendarId, [a, b], []);

    const movedA = busy('a', '2026-10-07T10:00:00Z', '2026-10-07T11:00:00Z');
    await calendars.applyBusyChanges(calendarId, [movedA], ['b', 'never-existed']);
    await calendars.applyBusyChanges(calendarId, [movedA], ['b']);

    expect(await calendars.busyBlocksInWindow(calendarId, window)).toEqual([movedA]);
  });

  it('lists only the blocks overlapping the window', async () => {
    const calendars = createCalendarSyncRepository(prisma, fixedClock(NOW));
    const inside = busy('in', '2026-10-05T10:00:00Z', '2026-10-05T11:00:00Z');
    const edge = busy('edge', '2026-10-02T23:00:00Z', '2026-10-03T01:00:00Z');
    const before = busy('old', '2026-09-01T10:00:00Z', '2026-09-01T11:00:00Z');
    await calendars.applyBusyChanges(calendarId, [inside, edge, before], []);

    const ids = (await calendars.busyBlocksInWindow(calendarId, window))
      .map((block) => block.externalEventId)
      .sort();

    expect(ids).toEqual(['edge', 'in']);
  });

  it('a full re-import sets the status back to OK with the fresh token', async () => {
    await repository().setSyncStatus(calendarId, 'RESYNCING');
    const calendars = createCalendarSyncRepository(prisma, fixedClock(NOW));

    await calendars.replaceBusyBlocks(calendarId, window, [], 'fresh-token');

    const row = await prisma.calendar.findUniqueOrThrow({ where: { id: calendarId } });
    expect(row).toMatchObject({ syncStatus: 'OK', syncToken: 'fresh-token' });
    expect(await calendars.findCalendar(calendarId)).toMatchObject({ syncToken: 'fresh-token' });
  });
});

describe('poll targets and renewal (M3)', () => {
  it('splits conflict calendars by channel health; an expired channel counts as unwatched', async () => {
    const sync = repository();
    const connection = await createCalendarConnection(prisma, userId);
    const watched = await createCalendar(prisma, connection, { checkConflicts: true });
    const expired = await createCalendar(prisma, connection, { checkConflicts: true });
    const none = await createCalendar(prisma, connection, { checkConflicts: true });
    await createCalendar(prisma, connection, { checkConflicts: false });
    await sync.setWatch(watched.id, watch(NOW + 3_600_000));
    await sync.setWatch(expired.id, watch(NOW - 1));

    expect(await sync.pollTargets(NOW, true)).toEqual([watched.id]);
    expect((await sync.pollTargets(NOW, false)).sort()).toEqual([expired.id, none.id].sort());
    expect(await sync.unwatchedCalendars(10)).toEqual([none.id]);
  });

  it('never polls calendars on a connection that needs reconnecting', async () => {
    const broken = await createCalendarConnection(prisma, userId, { status: 'NEEDS_RECONNECT' });
    await createCalendar(prisma, broken, { checkConflicts: true });

    expect(await repository().pollTargets(NOW, false)).toEqual([]);
    expect(await repository().unwatchedCalendars(10)).toEqual([]);
  });
});

describe('drift bookings (M2/M3)', () => {
  it('finds active bookings by Google event id, and upcoming ones for reconciliation', async () => {
    const event = await createEventType(prisma, userId);
    const host = { hostId: userId, eventTypeId: event.id };
    const active = await createBooking(prisma, host, {
      externalEventId: 'sch-active',
      startUtc: new Date(NOW + 86_400_000),
    });
    await createBooking(prisma, host, {
      externalEventId: 'sch-cancelled',
      status: 'CANCELLED',
      cancelledAt: new Date(NOW),
      cancelledBy: 'owner',
      startUtc: new Date(NOW + 2 * 86_400_000),
    });
    await createBooking(prisma, host, {
      externalEventId: 'sch-past',
      startUtc: new Date(NOW - 2 * 86_400_000),
    });
    const sync = repository();

    expect(await sync.findDriftBookings(userId, ['sch-active', 'sch-cancelled'])).toEqual([
      {
        id: active.id,
        externalEventId: 'sch-active',
        start: NOW + 86_400_000,
        end: NOW + 86_400_000 + 30 * 60_000,
        version: 1,
        needsAttention: null,
      },
    ]);
    expect(await sync.findDriftBookings(userId, [])).toEqual([]);
    expect((await sync.upcomingDriftBookings(userId, NOW, 10)).map((b) => b.id)).toEqual([
      active.id,
    ]);
  });
});
