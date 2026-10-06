import { Prisma } from '@scheduler/db';
import type {
  ConnectionTokenStore,
  ExternalBusyEvent,
  ExternalCalendar,
} from '@scheduler/integrations';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { Interval } from '@scheduler/scheduling';

import type { Clock } from '../../lib/clock';
import type { Database } from '../../lib/db';

const INSERT_CHUNK = 1000;

/**
 * Deletes a calendar's blocks overlapping `window`. A `tstzrange &&` overlap, so Postgres uses
 * the GiST index `busy_blocks_calendar_range` (the btree on `start_utc` would scan all history).
 */
export const deleteWindowQuery = (calendarId: string, window: Interval): Prisma.Sql => Prisma.sql`
  DELETE FROM busy_blocks
  WHERE calendar_id = ${calendarId}::uuid
    AND tstzrange(start_utc, end_utc, '[)')
        && tstzrange(${toDbInstant(window.start)}::timestamptz, ${toDbInstant(window.end)}::timestamptz, '[)')`;
const WRITABLE = new Set(['writer', 'owner']);

export interface SyncConnection {
  id: string;
  userId: string;
  status: 'ACTIVE' | 'NEEDS_RECONNECT';
}

export interface ImportCalendar {
  id: string;
  userId: string;
  externalId: string;
  connectionId: string;
  connectionStatus: 'ACTIVE' | 'NEEDS_RECONNECT';
  /** Phase 9: the token for the next incremental pass, if a full sync left one. */
  syncToken: string | null;
  /** Phase 9: bookings are written here, so reconciliation checks their events on it. */
  isDestination: boolean;
}

const busyBlockRow = (calendarId: string, event: ExternalBusyEvent) => ({
  calendarId,
  externalEventId: event.externalEventId,
  startUtc: toDbInstant(event.start),
  endUtc: toDbInstant(event.end),
  transparency: event.transparency,
  isAllDay: event.isAllDay,
  selfResponse: event.selfResponse,
  bookingId: event.bookingId,
  blockId: event.blockId,
});

export interface CalendarListResult {
  /** Calendars that block time (to import next). */
  conflictCalendarIds: string[];
  created: number;
  removed: number;
}

/** Calendar / BusyBlock / CalendarConnection writes for the calendar-sync jobs. */
export function createCalendarSyncRepository(prisma: Database, clock: Clock) {
  const tokenStore: ConnectionTokenStore = {
    async load(connectionId) {
      const row = await prisma.calendarConnection.findUnique({
        where: { id: connectionId },
        select: {
          encryptedAccessToken: true,
          encryptedRefreshToken: true,
          accessTokenExpiresAt: true,
          status: true,
        },
      });
      return row === null
        ? null
        : {
            encryptedAccessToken: row.encryptedAccessToken,
            encryptedRefreshToken: row.encryptedRefreshToken,
            expiresAt: fromDbInstant(row.accessTokenExpiresAt),
            status: row.status,
          };
    },
    async saveTokens(connectionId, { encryptedAccessToken, encryptedRefreshToken, expiresAt }) {
      await prisma.calendarConnection.updateMany({
        where: { id: connectionId },
        data: {
          encryptedAccessToken,
          ...(encryptedRefreshToken === undefined ? {} : { encryptedRefreshToken }),
          accessTokenExpiresAt: toDbInstant(expiresAt),
        },
      });
    },
    async markNeedsReconnect(connectionId, reason) {
      await prisma.$transaction([
        prisma.calendarConnection.updateMany({
          where: { id: connectionId },
          data: {
            status: 'NEEDS_RECONNECT',
            lastError: reason,
            lastErrorAt: toDbInstant(clock.now()),
          },
        }),
        // Phase 9: Google cannot be called to stop the channels; forget them (they expire, and
        // notifications for unknown channels get a 404). Reconnecting re-opens them.
        prisma.calendar.updateMany({
          where: { connectionId },
          data: {
            watchChannelId: null,
            watchResourceId: null,
            watchTokenHash: null,
            watchExpiresAt: null,
          },
        }),
      ]);
    },
  };

  return {
    tokenStore,

    findConnection: (connectionId: string): Promise<SyncConnection | null> =>
      prisma.calendarConnection.findUnique({
        where: { id: connectionId },
        select: { id: true, userId: true, status: true },
      }),

    /**
     * Mirrors Google's list: upsert by (connection, externalId), keep the owner's toggles, drop
     * calendars Google no longer lists. On the first sync the primary calendar blocks time, and
     * becomes the destination if the owner has none. `userId` is always the connection's.
     */
    syncCalendarList: (connection: SyncConnection, calendars: readonly ExternalCalendar[]) =>
      prisma.$transaction(async (tx): Promise<CalendarListResult> => {
        const existing = await tx.calendar.findMany({
          where: { connectionId: connection.id },
          select: { externalId: true },
        });
        const firstSync = existing.length === 0;
        const known = new Set(existing.map((row) => row.externalId));
        const listed = new Set(calendars.map((calendar) => calendar.externalId));

        const { count: removed } = await tx.calendar.deleteMany({
          where: { connectionId: connection.id, externalId: { notIn: [...listed] } },
        });
        for (const calendar of calendars) {
          const fields = {
            name: calendar.name,
            color: calendar.color,
            timeZone: calendar.timeZone,
            isPrimary: calendar.isPrimary,
            accessRole: calendar.accessRole,
          };
          await tx.calendar.upsert({
            where: {
              connectionId_externalId: {
                connectionId: connection.id,
                externalId: calendar.externalId,
              },
            },
            create: {
              ...fields,
              connectionId: connection.id,
              userId: connection.userId,
              externalId: calendar.externalId,
              checkConflicts: firstSync && calendar.isPrimary,
            },
            update: fields,
          });
        }
        // A calendar that stopped being writable cannot stay the destination.
        await tx.calendar.updateMany({
          where: {
            connectionId: connection.id,
            isDestination: true,
            accessRole: { notIn: [...WRITABLE] },
          },
          data: { isDestination: false },
        });
        const hasDestination =
          (await tx.calendar.count({ where: { userId: connection.userId, isDestination: true } })) >
          0;
        const primary = calendars.find(
          (calendar) => calendar.isPrimary && WRITABLE.has(calendar.accessRole),
        );
        if (!hasDestination && primary !== undefined) {
          await tx.calendar.update({
            where: {
              connectionId_externalId: {
                connectionId: connection.id,
                externalId: primary.externalId,
              },
            },
            data: { isDestination: true },
          });
        }
        const conflicts = await tx.calendar.findMany({
          where: { connectionId: connection.id, checkConflicts: true },
          select: { id: true },
        });
        return {
          conflictCalendarIds: conflicts.map((row) => row.id),
          created: calendars.filter((calendar) => !known.has(calendar.externalId)).length,
          removed,
        };
      }),

    findCalendar: async (calendarId: string): Promise<ImportCalendar | null> => {
      const row = await prisma.calendar.findUnique({
        where: { id: calendarId },
        select: {
          id: true,
          userId: true,
          externalId: true,
          connectionId: true,
          syncToken: true,
          isDestination: true,
          connection: { select: { status: true } },
        },
      });
      return row === null
        ? null
        : {
            id: row.id,
            userId: row.userId,
            externalId: row.externalId,
            connectionId: row.connectionId,
            connectionStatus: row.connection.status,
            syncToken: row.syncToken,
            isDestination: row.isDestination,
          };
    },

    /** Replace-in-window, in one transaction: blocks outside the window are untouched. */
    replaceBusyBlocks: (
      calendarId: string,
      window: Interval,
      events: readonly ExternalBusyEvent[],
      syncToken: string | null,
    ) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw(deleteWindowQuery(calendarId, window));
        // An event reaching into the window from outside was deleted with it; re-insert all
        // events of this import (upsert semantics via the unique (calendar, event) key).
        await tx.busyBlock.deleteMany({
          where: { calendarId, externalEventId: { in: events.map((e) => e.externalEventId) } },
        });
        for (let offset = 0; offset < events.length; offset += INSERT_CHUNK) {
          await tx.busyBlock.createMany({
            data: events
              .slice(offset, offset + INSERT_CHUNK)
              .map((event) => busyBlockRow(calendarId, event)),
          });
        }
        const now = toDbInstant(clock.now());
        await tx.calendar.update({
          where: { id: calendarId },
          data: {
            lastSyncedAt: now,
            lastFullSyncAt: now,
            syncToken,
            syncError: null,
            syncStatus: 'OK',
          },
        });
      }),

    /**
     * Phase 9: one page of an incremental delta (or a reconciliation fix) in one transaction:
     * `upserts` replace their rows by (calendar, event id), `deletes` go. Idempotent, so a page
     * replayed after a crash converges on the same state.
     */
    applyBusyChanges: async (
      calendarId: string,
      upserts: readonly ExternalBusyEvent[],
      deletes: readonly string[],
    ): Promise<void> => {
      if (upserts.length === 0 && deletes.length === 0) return;
      await prisma.$transaction(async (tx) => {
        await tx.busyBlock.deleteMany({
          where: {
            calendarId,
            externalEventId: { in: [...deletes, ...upserts.map((e) => e.externalEventId)] },
          },
        });
        for (let offset = 0; offset < upserts.length; offset += INSERT_CHUNK) {
          await tx.busyBlock.createMany({
            data: upserts
              .slice(offset, offset + INSERT_CHUNK)
              .map((event) => busyBlockRow(calendarId, event)),
          });
        }
      });
    },

    /** Phase 9 M3: the stored blocks overlapping `window`, as the import would have written them. */
    busyBlocksInWindow: async (
      calendarId: string,
      window: Interval,
    ): Promise<ExternalBusyEvent[]> => {
      const rows = await prisma.busyBlock.findMany({
        where: {
          calendarId,
          startUtc: { lt: toDbInstant(window.end) },
          endUtc: { gt: toDbInstant(window.start) },
        },
        select: {
          externalEventId: true,
          startUtc: true,
          endUtc: true,
          transparency: true,
          isAllDay: true,
          selfResponse: true,
          bookingId: true,
          blockId: true,
        },
      });
      return rows.map((row) => ({
        externalEventId: row.externalEventId,
        start: fromDbInstant(row.startUtc),
        end: fromDbInstant(row.endUtc),
        transparency: row.transparency === 'transparent' ? 'transparent' : 'opaque',
        isAllDay: row.isAllDay,
        selfResponse: row.selfResponse as ExternalBusyEvent['selfResponse'],
        bookingId: row.bookingId,
        blockId: row.blockId,
      }));
    },

    setSyncError: async (calendarId: string, error: string) => {
      await prisma.calendar.updateMany({ where: { id: calendarId }, data: { syncError: error } });
    },

    /** Removes the calendar (and its busy time); returns its owner, or null if already gone. */
    deleteCalendar: (calendarId: string): Promise<string | null> =>
      prisma.$transaction(async (tx) => {
        const calendar = await tx.calendar.findUnique({
          where: { id: calendarId },
          select: { userId: true },
        });
        if (calendar === null) return null;
        await tx.calendar.deleteMany({ where: { id: calendarId } });
        return calendar.userId;
      }),

    /** Every calendar the 10-minute refresh imports. */
    refreshTargets: async (): Promise<string[]> =>
      (
        await prisma.calendar.findMany({
          where: { checkConflicts: true, connection: { status: 'ACTIVE' } },
          select: { id: true },
        })
      ).map((row) => row.id),
  };
}

export type CalendarSyncRepository = ReturnType<typeof createCalendarSyncRepository>;
