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
import { enqueueIncrementalSync } from '@scheduler/jobs';
import type {
  FullImportPayload,
  FullResyncPayload,
  IncrementalSyncPayload,
  ReconcileCalendarPayload,
  SyncCalendarListPayload,
  WatchStartPayload,
  WatchStopPayload,
} from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';
import type { JobProcessor, WorkerContext } from '../../worker-factory';

import type { AttentionNotice } from './booking-drift';
import { fullImport } from './full-import';
import { fullResync } from './full-resync';
import { incrementalSync } from './incremental';
import type { IncrementalOutcome } from './incremental';
import { pollCalendars } from './poll';
import type { CalendarSyncQueue } from './queue';
import { reconcileAll, reconcileCalendar } from './reconcile';
import { renewChannels } from './renew-channels';
import type { CalendarSyncRepository } from './repository';
import { syncCalendarList } from './sync-calendar-list';
import type { SyncLease, SyncLock } from './sync-lock';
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
  /** Phase 9 M2: one sync per calendar at a time. */
  lock: SyncLock;
  /** Phase 9 M3: tells the owner a booking's Google event was moved or deleted. */
  notify: (notice: AttentionNotice) => Promise<void>;
}

/** Another sync of this calendar is running: retry (BullMQ backoff) once it is done. */
export class CalendarBusyError extends Error {
  override readonly name = 'CalendarBusyError';

  constructor() {
    super('Another sync of this calendar is running');
  }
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

  /** Runs `work` holding the calendar's sync lock; `onBusy` when another sync holds it. */
  async function locked<T>(
    calendarId: string,
    work: (lease: SyncLease) => Promise<T>,
    onBusy: () => Promise<T>,
  ): Promise<T> {
    const lease = await deps.lock.acquire(calendarId);
    if (lease === null) return onBusy();
    try {
      return await work(lease);
    } finally {
      await lease.release();
    }
  }

  const retryWhenFree = (): Promise<never> => Promise.reject(new CalendarBusyError());

  /** A per-calendar job: under the lock, with Google's "calendar gone" / permanent errors handled. */
  async function perCalendar<T>(
    calendarId: string,
    context: WorkerContext,
    work: (lease: SyncLease) => Promise<T>,
    onBusy: () => Promise<T> = retryWhenFree,
  ) {
    try {
      return await locked(calendarId, work, onBusy);
    } catch (error) {
      return await onCalendarError(calendarId, error, context);
    }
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
          return await perCalendar(calendarId, context, () => fullImport(deps, calendarId));
        }
        case 'full-resync': {
          const { calendarId } = job.data as FullResyncPayload;
          return await perCalendar(calendarId, context, () => fullResync(deps, calendarId));
        }
        // The Phase 5 10-minute scheduler, narrowed by Phase 9 to calendars without a healthy
        // push channel (its scheduler id is kept so no orphan schedule stays behind in Redis).
        case 'refresh-all':
          return await pollCalendars(deps, false);
        case 'safety-poll':
          return await pollCalendars(deps, true);
        case 'renew-channels':
          return await renewChannels(deps);
        case 'reconcile':
          return await reconcileAll(deps);
        case 'reconcile-calendar': {
          const { calendarId } = job.data as ReconcileCalendarPayload;
          const outcome = await perCalendar(calendarId, context, (lease) =>
            reconcileCalendar(deps, calendarId, lease),
          );
          if (outcome.status === 'reconciled' && outcome.driftFixed > 0) {
            context.logger.warn(
              { calendarId, driftFixed: outcome.driftFixed },
              'Calendar reconciliation fixed drift that incremental sync missed',
            );
          }
          return outcome;
        }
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
          const { calendarId } = job.data as IncrementalSyncPayload;
          return await perCalendar<IncrementalOutcome | { status: 'skipped'; reason: 'locked' }>(
            calendarId,
            context,
            (lease) => incrementalSync(deps, calendarId, lease),
            // A sync is running: one more right after it picks up whatever this job was for.
            async () => {
              await enqueueIncrementalSync(deps.queue, calendarId);
              return { status: 'skipped', reason: 'locked' };
            },
          );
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
