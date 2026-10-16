import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';
import { enqueueFullImport, enqueueWatchStart, enqueueWatchStop } from '@scheduler/jobs';
import type { FullImportReason } from '@scheduler/jobs';
import { ErrorCode } from '@scheduler/shared';
import type { CalendarPatch, CalendarView, IntegrationsView } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { AppError, fieldError, NotFoundError } from '../../lib/errors';

import type { CalendarSyncQueue } from './oauth.service';
import type { IntegrationsRepository } from './repository';

type ConnectionRow = Awaited<ReturnType<IntegrationsRepository['listConnections']>>[number];
type CalendarRow = ConnectionRow['calendars'][number];

const WRITABLE = new Set(['writer', 'owner']);

export const calendarView = (calendar: CalendarRow): CalendarView => ({
  id: calendar.id,
  name: calendar.name,
  color: calendar.color,
  timeZone: calendar.timeZone,
  isPrimary: calendar.isPrimary,
  accessRole: calendar.accessRole as CalendarView['accessRole'],
  writable: WRITABLE.has(calendar.accessRole),
  checkConflicts: calendar.checkConflicts,
  isDestination: calendar.isDestination,
  ignoreFree: calendar.ignoreFree,
  ignoreAllDay: calendar.ignoreAllDay,
  ignoreDeclined: calendar.ignoreDeclined,
  lastSyncedAt: calendar.lastSyncedAt?.toISOString() ?? null,
  syncError: calendar.syncError,
});

export interface CalendarsServiceDeps {
  repository: IntegrationsRepository;
  syncQueue: CalendarSyncQueue;
  redis: Pick<Redis, 'incr'>;
  clock: Clock;
  available: () => boolean;
}

export function createCalendarsService({
  repository,
  syncQueue,
  redis,
  clock,
  available,
}: CalendarsServiceDeps) {
  const importCalendar = (calendarId: string, reason: FullImportReason) =>
    enqueueFullImport(syncQueue, calendarId, reason, clock.now());

  return {
    async overview(userId: string): Promise<IntegrationsView> {
      const [connections, settings] = await Promise.all([
        repository.listConnections(userId),
        repository.getSettings(userId),
      ]);
      const views = connections.map((connection) => ({
        id: connection.id,
        provider: connection.provider,
        email: connection.email,
        status: connection.status,
        lastError: connection.lastError,
        calendars: connection.calendars.map(calendarView),
      }));
      const destination = connections
        .flatMap((connection) =>
          connection.calendars.map((calendar) => ({ calendar, status: connection.status })),
        )
        .find(({ calendar }) => calendar.isDestination);
      return {
        available: available(),
        connections: views,
        destinationCalendarId: destination?.calendar.id ?? null,
        settings,
        meetReady: destination?.status === 'ACTIVE',
      };
    },

    async updateCalendar(
      userId: string,
      calendarId: string,
      patch: CalendarPatch,
    ): Promise<CalendarView> {
      const before = await repository.findCalendar(userId, calendarId);
      if (before === null) throw new NotFoundError('Calendar not found');
      const after = await repository.updateCalendar(calendarId, patch);
      // Toggles apply at query time (D3); a calendar that starts blocking time needs its events.
      if (!before.checkConflicts && after.checkConflicts) {
        await importCalendar(calendarId, 'toggle');
        // Phase 9 M1: the worker opens a push channel if push sync is on (no-op otherwise).
        await enqueueWatchStart(syncQueue, calendarId);
      }
      if (before.checkConflicts && !after.checkConflicts)
        await enqueueWatchStop(syncQueue, calendarId);
      await invalidateAvailability(redis, userId);
      return calendarView(after);
    },

    async setDestination(userId: string, calendarId: string): Promise<void> {
      const outcome = await repository.setDestination(userId, calendarId);
      if (outcome === 'not-found') throw new NotFoundError('Calendar not found');
      if (outcome === 'not-writable')
        throw fieldError(['calendarId'], 'Bookings can only go to a calendar you can edit');
      if (outcome === 'needs-reconnect') {
        throw new AppError(
          ErrorCode.CONFLICT,
          409,
          'Reconnect this Google account before using it for bookings',
        );
      }
    },

    updateSettings: (userId: string, googleSendsInvites: boolean) =>
      repository.saveSettings(userId, googleSendsInvites),

    /** "Refresh now": one manual import per conflict calendar (deduped per minute). */
    async refresh(userId: string): Promise<{ enqueued: number }> {
      const calendarIds = await repository.conflictCalendarIds(userId);
      await Promise.all(calendarIds.map((id) => importCalendar(id, 'manual')));
      return { enqueued: calendarIds.length };
    },

    meetReady: (userId: string) => repository.meetReady(userId),
  };
}

export type CalendarsService = ReturnType<typeof createCalendarsService>;
