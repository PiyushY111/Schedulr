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
import type {
  FullImportPayload,
  IncrementalSyncPayload,
  SyncCalendarListPayload,
  WatchStartPayload,
  WatchStopPayload,
} from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';
import type { JobProcessor, WorkerContext } from '../../worker-factory';

import { fullImport } from './full-import';
import type { CalendarSyncQueue } from './queue';
import { refreshAll } from './refresh-all';
import type { CalendarSyncRepository } from './repository';
import { syncCalendarList } from './sync-calendar-list';
import type { SyncStateRepository } from './sync-state.repository';
import { watchStart } from './watch-start';
import type { PushSyncSettings } from './watch-start';
import { watchStop } from './watch-stop';

export interface CalendarSyncDeps {
  repository: CalendarSyncRepository;
  provider: CalendarProvider;
  tokens: TokenManager;
  queue: CalendarSyncQueue;
  redis: Pick<Redis, 'incr'>;
  clock: Clock;
  importDays: number;
  maxEvents: number;
  /** Phase 9: push channels. */
  syncState: SyncStateRepository;
  push: PushSyncSettings;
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

  const watchDeps = {
    repository: deps.syncState,
    provider: deps.provider,
    tokens: deps.tokens,
    queue: deps.queue,
    clock: deps.clock,
    push: deps.push,
  };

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
        case 'watch-start': {
          const { calendarId } = job.data as WatchStartPayload;
          try {
            return await watchStart(watchDeps, calendarId);
          } catch (error) {
            // Some calendars (e.g. holiday feeds) cannot be watched: polling keeps them fresh.
            if (error instanceof ProviderPermissionError)
              return { status: 'skipped', reason: 'push_not_supported' };
            return await onCalendarError(calendarId, error, context);
          }
        }
        case 'watch-stop':
          return await watchStop(watchDeps, (job.data as WatchStopPayload).calendarId);
        case 'incremental': {
          // Until M2's syncToken pass exists, a change notification re-imports the window.
          const { calendarId } = job.data as IncrementalSyncPayload;
          try {
            return await fullImport(deps, calendarId);
          } catch (error) {
            return await onCalendarError(calendarId, error, context);
          }
        }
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
