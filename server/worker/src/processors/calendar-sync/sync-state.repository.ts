import { Prisma } from '@scheduler/db';
import type { CalendarSyncStatus, NeedsAttentionReason } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { Clock } from '../../lib/clock';
import type { Database } from '../../lib/db';

/** A Google push channel as stored (the raw channel token is never kept, only its sha256). */
export interface CalendarWatch {
  channelId: string;
  resourceId: string;
  tokenHash: string;
  expiresAt: EpochMs;
}

export interface ExpiringWatch extends CalendarWatch {
  calendarId: string;
  userId: string;
}

/** What the watch jobs need to decide whether a calendar should have a channel. */
export interface WatchTarget {
  id: string;
  userId: string;
  externalId: string;
  connectionId: string;
  connectionStatus: 'ACTIVE' | 'NEEDS_RECONNECT';
  checkConflicts: boolean;
  watch: CalendarWatch | null;
}

const ACTIVE_BOOKING = ['PENDING', 'CONFIRMED'] as const;

const driftBookingSelect = {
  id: true,
  externalEventId: true,
  startUtc: true,
  endUtc: true,
  version: true,
  needsAttention: true,
} as const;

const toDriftBooking = (row: {
  id: string;
  externalEventId: string | null;
  startUtc: Date;
  endUtc: Date;
  version: number;
  needsAttention: NeedsAttentionReason | null;
}): DriftBooking[] =>
  row.externalEventId === null
    ? []
    : [
        {
          id: row.id,
          externalEventId: row.externalEventId,
          start: fromDbInstant(row.startUtc),
          end: fromDbInstant(row.endUtc),
          version: row.version,
          needsAttention: row.needsAttention,
        },
      ];

export type { NeedsAttentionReason };

/** An active booking whose Google event we can compare (Phase 9 M3 drift check). */
export interface DriftBooking {
  id: string;
  externalEventId: string;
  start: EpochMs;
  end: EpochMs;
  version: number;
  needsAttention: NeedsAttentionReason | null;
}

export interface AttentionDetail {
  googleStartUtc: string | null;
  googleEndUtc: string | null;
}

/**
 * Phase 9: push-channel and incremental-sync state on Calendar, and the needs-attention flag on
 * Booking. Used by the watch, incremental-sync, renewal and reconciliation jobs (M1–M3).
 */
export function createSyncStateRepository(prisma: Database, clock: Clock) {
  const now = () => toDbInstant(clock.now());

  return {
    async findWatchTarget(calendarId: string): Promise<WatchTarget | null> {
      const row = await prisma.calendar.findUnique({
        where: { id: calendarId },
        select: {
          id: true,
          userId: true,
          externalId: true,
          connectionId: true,
          checkConflicts: true,
          watchChannelId: true,
          watchResourceId: true,
          watchTokenHash: true,
          watchExpiresAt: true,
          connection: { select: { status: true } },
        },
      });
      if (row === null) return null;
      const { watchChannelId, watchResourceId, watchTokenHash, watchExpiresAt } = row;
      const watch =
        watchChannelId === null ||
        watchResourceId === null ||
        watchTokenHash === null ||
        watchExpiresAt === null
          ? null
          : {
              channelId: watchChannelId,
              resourceId: watchResourceId,
              tokenHash: watchTokenHash,
              expiresAt: fromDbInstant(watchExpiresAt),
            };
      return {
        id: row.id,
        userId: row.userId,
        externalId: row.externalId,
        connectionId: row.connectionId,
        connectionStatus: row.connection.status,
        checkConflicts: row.checkConflicts,
        watch,
      };
    },

    async setWatch(calendarId: string, watch: CalendarWatch): Promise<void> {
      await prisma.calendar.updateMany({
        where: { id: calendarId },
        data: {
          watchChannelId: watch.channelId,
          watchResourceId: watch.resourceId,
          watchTokenHash: watch.tokenHash,
          watchExpiresAt: toDbInstant(watch.expiresAt),
        },
      });
    },

    /**
     * After `channels.stop` or when Google says the channel is gone. With `channelId`, only if
     * that channel is still the current one (a renewal may have replaced it meanwhile).
     */
    async clearWatch(calendarId: string, channelId?: string): Promise<void> {
      await prisma.calendar.updateMany({
        where: {
          id: calendarId,
          ...(channelId === undefined ? {} : { watchChannelId: channelId }),
        },
        data: {
          watchChannelId: null,
          watchResourceId: null,
          watchTokenHash: null,
          watchExpiresAt: null,
        },
      });
    },

    /** Channels the renewal job must replace: expiring before `before`, oldest first. */
    async watchesExpiringBefore(before: EpochMs, limit: number): Promise<ExpiringWatch[]> {
      const rows = await prisma.calendar.findMany({
        where: { watchExpiresAt: { lt: toDbInstant(before) }, watchChannelId: { not: null } },
        select: {
          id: true,
          userId: true,
          watchChannelId: true,
          watchResourceId: true,
          watchTokenHash: true,
          watchExpiresAt: true,
        },
        orderBy: { watchExpiresAt: 'asc' },
        take: limit,
      });
      return rows.flatMap((row) =>
        row.watchChannelId === null ||
        row.watchResourceId === null ||
        row.watchTokenHash === null ||
        row.watchExpiresAt === null
          ? []
          : [
              {
                calendarId: row.id,
                userId: row.userId,
                channelId: row.watchChannelId,
                resourceId: row.watchResourceId,
                tokenHash: row.watchTokenHash,
                expiresAt: fromDbInstant(row.watchExpiresAt),
              },
            ],
      );
    },

    /**
     * M3: calendars that block time on a usable connection, split by channel health (decision
     * D5). Healthy = a channel that has not expired; channels last at most about a week, so an
     * unexpired one is always younger than the plan's 7-day silence limit.
     */
    async pollTargets(nowMs: EpochMs, watched: boolean): Promise<string[]> {
      const at = toDbInstant(nowMs);
      const rows = await prisma.calendar.findMany({
        where: {
          checkConflicts: true,
          connection: { status: 'ACTIVE' },
          ...(watched
            ? { watchChannelId: { not: null }, watchExpiresAt: { gt: at } }
            : {
                OR: [
                  { watchChannelId: null },
                  { watchExpiresAt: null },
                  { watchExpiresAt: { lte: at } },
                ],
              }),
        },
        select: { id: true },
      });
      return rows.map((row) => row.id);
    },

    /** M3 self-healing: conflict calendars on a usable connection that have no channel. */
    async unwatchedCalendars(limit: number): Promise<string[]> {
      const rows = await prisma.calendar.findMany({
        where: { checkConflicts: true, connection: { status: 'ACTIVE' }, watchChannelId: null },
        select: { id: true },
        take: limit,
      });
      return rows.map((row) => row.id);
    },

    /** Active bookings of `hostId` whose Google event is one of `externalEventIds`. */
    async findDriftBookings(
      hostId: string,
      externalEventIds: readonly string[],
    ): Promise<DriftBooking[]> {
      if (externalEventIds.length === 0) return [];
      const rows = await prisma.booking.findMany({
        where: {
          hostId,
          status: { in: [...ACTIVE_BOOKING] },
          externalEventId: { in: [...externalEventIds] },
        },
        select: driftBookingSelect,
      });
      return rows.flatMap(toDriftBooking);
    },

    /** M3 reconciliation: active bookings not yet over that have a Google event, soonest first. */
    async upcomingDriftBookings(
      hostId: string,
      fromMs: EpochMs,
      limit: number,
    ): Promise<DriftBooking[]> {
      const rows = await prisma.booking.findMany({
        where: {
          hostId,
          status: { in: [...ACTIVE_BOOKING] },
          externalEventId: { not: null },
          endUtc: { gt: toDbInstant(fromMs) },
        },
        select: driftBookingSelect,
        orderBy: { startUtc: 'asc' },
        take: limit,
      });
      return rows.flatMap(toDriftBooking);
    },

    /**
     * Records a push notification. Returns false (and changes nothing) for one older than the
     * newest seen: Google may deliver out of order, and a stale one must not re-trigger work.
     */
    async recordNotification(calendarId: string, messageNumber: bigint): Promise<boolean> {
      const { count } = await prisma.calendar.updateMany({
        where: {
          id: calendarId,
          OR: [{ lastMessageNumber: null }, { lastMessageNumber: { lt: messageNumber } }],
        },
        data: { lastMessageNumber: messageNumber, lastNotificationAt: now() },
      });
      return count > 0;
    },

    /** A successful incremental pass: the new sync token, and the calendar back to OK. */
    async saveIncremental(calendarId: string, syncToken: string | null): Promise<void> {
      await prisma.calendar.updateMany({
        where: { id: calendarId },
        data: {
          syncToken,
          lastIncrementalAt: now(),
          lastSyncedAt: now(),
          syncStatus: 'OK',
          syncError: null,
        },
      });
    },

    /** RESYNCING after a 410 (token rejected), ERROR with a reason, OK clears the error. */
    async setSyncStatus(
      calendarId: string,
      status: CalendarSyncStatus,
      error: string | null = null,
    ): Promise<void> {
      await prisma.calendar.updateMany({
        where: { id: calendarId },
        data: {
          syncStatus: status,
          syncError: status === 'ERROR' ? error : null,
          ...(status === 'RESYNCING' ? { syncToken: null } : {}),
        },
      });
    },

    /** Flags an active booking whose Google event changed outside the app (M3 reconciliation). */
    async markNeedsAttention(
      bookingId: string,
      reason: NeedsAttentionReason,
      detail: AttentionDetail,
    ): Promise<boolean> {
      const { count } = await prisma.booking.updateMany({
        where: { id: bookingId, status: { in: [...ACTIVE_BOOKING] } },
        data: {
          needsAttention: reason,
          needsAttentionAt: now(),
          needsAttentionDetail: { ...detail },
        },
      });
      return count > 0;
    },

    /** The owner resolved it, or Google matches the booking again. */
    async clearNeedsAttention(bookingId: string): Promise<void> {
      await prisma.booking.updateMany({
        where: { id: bookingId },
        data: { needsAttention: null, needsAttentionAt: null, needsAttentionDetail: Prisma.DbNull },
      });
    },
  };
}

export type SyncStateRepository = ReturnType<typeof createSyncStateRepository>;
