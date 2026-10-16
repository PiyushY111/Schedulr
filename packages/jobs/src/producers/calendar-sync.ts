import type { JobsOptions } from 'bullmq';

import {
  calendarSyncDedupeIds,
  calendarSyncJobIds,
  calendarSyncJobOptions,
  INCREMENTAL_COALESCE_MS,
} from '../calendar';
import type { FullImportReason } from '../calendar';
import { enqueue } from '../create-queue';
import type { QueueName } from '../names';

interface CalendarSyncQueue {
  readonly name: typeof QueueName.CALENDAR_SYNC;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** Re-reads a connection's calendar list (after connect, and before every import round). */
export const enqueueCalendarListSync = (
  queue: CalendarSyncQueue,
  connectionId: string,
  now: number,
) =>
  enqueue(
    queue,
    'sync-calendar-list',
    { connectionId },
    {
      ...calendarSyncJobOptions,
      jobId: calendarSyncJobIds.syncCalendarList(connectionId, now),
    },
  );

/** Imports a calendar's busy time; repeated calls in the same time bucket are one job. */
export const enqueueFullImport = (
  queue: CalendarSyncQueue,
  calendarId: string,
  reason: FullImportReason,
  now: number,
) =>
  enqueue(
    queue,
    'full-import',
    { calendarId, reason },
    {
      ...calendarSyncJobOptions,
      jobId: calendarSyncJobIds.fullImport(calendarId, reason, now),
    },
  );

/** Phase 9: opens (or keeps) the calendar's push channel; one pending job per calendar. */
export const enqueueWatchStart = (queue: CalendarSyncQueue, calendarId: string) =>
  enqueue(
    queue,
    'watch-start',
    { calendarId },
    { ...calendarSyncJobOptions, deduplication: { id: calendarSyncDedupeIds.watch(calendarId) } },
  );

/** Phase 9: closes the calendar's push channel if it should no longer have one. */
export const enqueueWatchStop = (queue: CalendarSyncQueue, calendarId: string) =>
  enqueue(
    queue,
    'watch-stop',
    { calendarId },
    { ...calendarSyncJobOptions, deduplication: { id: calendarSyncDedupeIds.watch(calendarId) } },
  );

/** Phase 9: a notification said "something changed"; bursts coalesce into one delayed run. */
export const enqueueIncrementalSync = (queue: CalendarSyncQueue, calendarId: string) =>
  enqueue(
    queue,
    'incremental',
    { calendarId },
    {
      ...calendarSyncJobOptions,
      delay: INCREMENTAL_COALESCE_MS,
      deduplication: {
        id: calendarSyncDedupeIds.incremental(calendarId),
        ttl: INCREMENTAL_COALESCE_MS,
      },
    },
  );

/** Phase 9 M2: after a 410, one pending full resync per calendar (later 410s join it). */
export const enqueueFullResync = (queue: CalendarSyncQueue, calendarId: string) =>
  enqueue(
    queue,
    'full-resync',
    { calendarId },
    { ...calendarSyncJobOptions, deduplication: { id: calendarSyncDedupeIds.resync(calendarId) } },
  );

/** Phase 9 M3: the nightly backstop for one calendar; repeated runs the same day are one job. */
export const enqueueReconcileCalendar = (
  queue: CalendarSyncQueue,
  calendarId: string,
  now: number,
) =>
  enqueue(
    queue,
    'reconcile-calendar',
    { calendarId },
    { ...calendarSyncJobOptions, jobId: calendarSyncJobIds.reconcile(calendarId, now) },
  );
