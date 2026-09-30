import type { JobsOptions } from 'bullmq';

import { calendarSyncJobIds, calendarSyncJobOptions } from '../calendar';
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
