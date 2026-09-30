import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';
import {
  ConnectionMissingError,
  ProviderError,
  ProviderNotConfiguredError,
  ProviderNotFoundError,
  ProviderPermissionError,
  ProviderReauthRequiredError,
} from '@scheduler/integrations';
import type { CalendarProvider, TokenManager } from '@scheduler/integrations';
import type { FullImportPayload, SyncCalendarListPayload } from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';
import type { JobProcessor, WorkerContext } from '../../worker-factory';

import { fullImport } from './full-import';
import type { CalendarSyncQueue } from './queue';
import { refreshAll } from './refresh-all';
import type { CalendarSyncRepository } from './repository';
import { syncCalendarList } from './sync-calendar-list';

export interface CalendarSyncDeps {
  repository: CalendarSyncRepository;
  provider: CalendarProvider;
  tokens: TokenManager;
  queue: CalendarSyncQueue;
  redis: Pick<Redis, 'incr'>;
  clock: Clock;
  importDays: number;
  maxEvents: number;
}

/** Errors that no retry can fix: fail the job now (dead letter) instead of hammering Google. */
const isPermanent = (error: unknown) =>
  error instanceof ProviderReauthRequiredError ||
  error instanceof ProviderPermissionError ||
  error instanceof ProviderNotConfiguredError;

const syncErrorOf = (error: unknown) =>
  error instanceof ProviderPermissionError
    ? 'permission_denied'
    : error instanceof ProviderNotConfiguredError
      ? 'not_configured'
      : 'needs_reconnect';

export function createCalendarSyncProcessor(deps: CalendarSyncDeps): JobProcessor {
  async function onCalendarError(calendarId: string, error: unknown, context: WorkerContext) {
    if (error instanceof ProviderNotFoundError) {
      // Removed in Google: forget it (and its busy time).
      const ownerId = await deps.repository.deleteCalendar(calendarId);
      // Its busy time is gone too: cached slots must be recomputed.
      if (ownerId !== null) await invalidateAvailability(deps.redis, ownerId);
      context.logger.info({ calendarId }, 'Calendar no longer exists in Google; removed');
      return { status: 'skipped', reason: 'calendar_gone' } as const;
    }
    if (isPermanent(error)) {
      await deps.repository.setSyncError(calendarId, syncErrorOf(error));
    }
    throw error;
  }

  return async (job: Job, context: WorkerContext) => {
    try {
      switch (job.name) {
        case 'sync-calendar-list':
          return await syncCalendarList(deps, (job.data as SyncCalendarListPayload).connectionId);
        case 'full-import': {
          const { calendarId } = job.data as FullImportPayload;
          try {
            return await fullImport(deps, calendarId);
          } catch (error) {
            return await onCalendarError(calendarId, error, context);
          }
        }
        case 'refresh-all':
          return await refreshAll(deps);
        default:
          throw new UnrecoverableError(`Unknown calendar-sync job ${job.name}`);
      }
    } catch (error) {
      if (error instanceof ConnectionMissingError)
        return { status: 'skipped', reason: 'connection_gone' };
      if (isPermanent(error)) {
        context.logger.warn(
          { err: error, jobName: job.name },
          'Calendar sync stopped: the connection needs attention',
        );
        throw new UnrecoverableError(error instanceof ProviderError ? error.name : 'unrecoverable');
      }
      throw error;
    }
  };
}
