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
