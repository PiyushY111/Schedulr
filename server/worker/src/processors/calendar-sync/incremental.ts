import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';
import { ProviderSyncTokenExpiredError } from '@scheduler/integrations';
import type { CalendarProvider, TokenManager } from '@scheduler/integrations';
import { enqueueFullResync } from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';

import { planChanges } from './apply-changes';
import { settleDrift } from './booking-drift';
import type { DriftDeps, DriftResult, GoogleObservation } from './booking-drift';
import { importWindow } from './full-import';
import type { CalendarSyncQueue } from './queue';
import type { CalendarSyncRepository } from './repository';
import { SyncLeaseLostError } from './sync-lock';
import type { SyncLease } from './sync-lock';
import type { SyncStateRepository } from './sync-state.repository';

export interface IncrementalDeps {
  repository: Pick<CalendarSyncRepository, 'findCalendar' | 'applyBusyChanges'>;
  syncState: Pick<
    SyncStateRepository,
    | 'saveIncremental'
    | 'setSyncStatus'
    | 'findDriftBookings'
    | 'markNeedsAttention'
    | 'clearNeedsAttention'
  >;
  provider: Pick<CalendarProvider, 'listEventChanges'>;
  tokens: Pick<TokenManager, 'forConnection'>;
  queue: CalendarSyncQueue;
  redis: Pick<Redis, 'incr'>;
  clock: Clock;
  importDays: number;
  notify: DriftDeps['notify'];
}

export type IncrementalOutcome =
  | ({ status: 'synced'; upserted: number; deleted: number } & DriftResult)
  | { status: 'resync_scheduled'; reason: 'no_token' | 'token_expired' }
  | { status: 'skipped'; reason: 'calendar_gone' | 'needs_reconnect' };

/** Booking drift for the events of this run (last observation per event wins). */
async function driftOf(
  deps: IncrementalDeps,
  hostId: string,
  candidates: ReadonlyMap<string, GoogleObservation>,
): Promise<DriftResult> {
  if (candidates.size === 0) return { flagged: 0, cleared: 0 };
  const bookings = await deps.syncState.findDriftBookings(hostId, [...candidates.keys()]);
  const pairs = bookings.flatMap((booking) => {
    const observed = candidates.get(booking.externalEventId);
    return observed === undefined ? [] : [{ booking, observed }];
  });
  return settleDrift({ repository: deps.syncState, notify: deps.notify }, pairs);
}

/**
 * Phase 9 M2 `incremental`: applies Google's delta since the stored sync token, one transaction
 * per page, and stores the next token only after every page landed — a crash replays the delta,
 * and the writes are idempotent. Runs under the calendar's sync lock (`lease`). Without a token,
 * or when Google rejects it (410), one full resync is queued instead. Provider errors throw: the
 * job retries with backoff (rate limits, 5xx) or the processor stops it (invalid_grant).
 */
export async function incrementalSync(
  deps: IncrementalDeps,
  calendarId: string,
  lease: Pick<SyncLease, 'extend'>,
): Promise<IncrementalOutcome> {
  const calendar = await deps.repository.findCalendar(calendarId);
  if (calendar === null) return { status: 'skipped', reason: 'calendar_gone' };
  if (calendar.connectionStatus !== 'ACTIVE')
    return { status: 'skipped', reason: 'needs_reconnect' };
  if (calendar.syncToken === null) {
    await enqueueFullResync(deps.queue, calendarId);
    return { status: 'resync_scheduled', reason: 'no_token' };
  }

  const auth = deps.tokens.forConnection(calendar.connectionId);
  const window = importWindow(deps.clock.now(), deps.importDays);
  const drift = new Map<string, GoogleObservation>();
  let upserted = 0;
  let deleted = 0;
  let pageToken: string | undefined;
  let nextSyncToken: string | null = null;
  try {
    do {
      const page = await deps.provider.listEventChanges(auth, calendar.externalId, {
        syncToken: calendar.syncToken,
        pageToken,
      });
      const plan = planChanges(page.changes, window);
      await deps.repository.applyBusyChanges(calendarId, plan.upserts, plan.deletes);
      for (const { externalEventId, observed } of plan.drift) drift.set(externalEventId, observed);
      upserted += plan.upserts.length;
      deleted += plan.deletes.length;
      if (!(await lease.extend())) throw new SyncLeaseLostError();
      pageToken = page.nextPageToken ?? undefined;
      nextSyncToken = page.nextSyncToken;
    } while (pageToken !== undefined);
  } catch (error) {
    if (!(error instanceof ProviderSyncTokenExpiredError)) throw error;
    // Blocks stay as they are until the resync replaces them: no slot opens up meanwhile.
    await deps.syncState.setSyncStatus(calendarId, 'RESYNCING');
    await enqueueFullResync(deps.queue, calendarId);
    return { status: 'resync_scheduled', reason: 'token_expired' };
  }

  await deps.syncState.saveIncremental(calendarId, nextSyncToken);
  if (upserted + deleted > 0) await invalidateAvailability(deps.redis, calendar.userId);
  const settled = await driftOf(deps, calendar.userId, drift);
  return { status: 'synced', upserted, deleted, ...settled };
}
