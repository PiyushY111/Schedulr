import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';
import type {
  AccessTokenSource,
  CalendarProvider,
  ExternalBusyEvent,
  TokenManager,
} from '@scheduler/integrations';
import { enqueueReconcileCalendar } from '@scheduler/jobs';
import { DAY_MS } from '@scheduler/scheduling';
import type { EpochMs, Interval } from '@scheduler/scheduling';

import type { Clock } from '../../lib/clock';

import { settleDrift } from './booking-drift';
import type { DriftBooking, DriftDeps, DriftResult, GoogleObservation } from './booking-drift';
import { importWindow } from './full-import';
import type { CalendarSyncQueue } from './queue';
import type { CalendarSyncRepository, ImportCalendar } from './repository';
import { SyncLeaseLostError } from './sync-lock';
import type { SyncLease } from './sync-lock';
import type { SyncStateRepository } from './sync-state.repository';

/** Upcoming bookings checked per calendar per night (one `events.get` each). */
export const RECONCILE_BOOKING_LIMIT = 500;

export interface ReconcileDeps {
  repository: Pick<
    CalendarSyncRepository,
    'findCalendar' | 'busyBlocksInWindow' | 'applyBusyChanges' | 'refreshTargets'
  >;
  syncState: Pick<
    SyncStateRepository,
    'upcomingDriftBookings' | 'markNeedsAttention' | 'clearNeedsAttention'
  >;
  provider: Pick<CalendarProvider, 'listEventsPage' | 'getEvent'>;
  tokens: Pick<TokenManager, 'forConnection'>;
  queue: CalendarSyncQueue;
  redis: Pick<Redis, 'incr'>;
  clock: Clock;
  importDays: number;
  maxEvents: number;
  notify: DriftDeps['notify'];
}

export interface BlockDiff {
  upserts: ExternalBusyEvent[];
  deletes: string[];
  /** Blocks that were missing, extra or different: what incremental sync should have done. */
  driftFixed: number;
  /** New blocks in the window's newest day (it moved forward since last night): not drift. */
  extended: number;
}

export type ReconcileOutcome =
  | ({
      status: 'reconciled';
      driftFixed: number;
      extended: number;
      bookingsChecked: number;
    } & DriftResult)
  | { status: 'skipped'; reason: 'calendar_gone' | 'needs_reconnect' | 'too_many_events' };

const sameBlock = (a: ExternalBusyEvent, b: ExternalBusyEvent) =>
  a.start === b.start &&
  a.end === b.end &&
  a.transparency === b.transparency &&
  a.isAllDay === b.isAllDay &&
  a.selfResponse === b.selfResponse &&
  a.bookingId === b.bookingId &&
  a.blockId === b.blockId;

/** Stored blocks vs a fresh full list of the same window. */
export function diffBlocks(
  stored: readonly ExternalBusyEvent[],
  fresh: readonly ExternalBusyEvent[],
  horizonStart: EpochMs,
): BlockDiff {
  const byId = new Map(stored.map((block) => [block.externalEventId, block]));
  const seen = new Set<string>();
  const diff: BlockDiff = { upserts: [], deletes: [], driftFixed: 0, extended: 0 };
  for (const event of fresh) {
    seen.add(event.externalEventId);
    const current = byId.get(event.externalEventId);
    if (current !== undefined && sameBlock(current, event)) continue;
    diff.upserts.push(event);
    if (current === undefined && event.start >= horizonStart) diff.extended += 1;
    else diff.driftFixed += 1;
  }
  for (const block of stored) {
    if (seen.has(block.externalEventId)) continue;
    diff.deletes.push(block.externalEventId);
    diff.driftFixed += 1;
  }
  return diff;
}

/** Every page of the window, like the import, but nothing is stored (and no token is kept). */
async function listWindow(
  deps: ReconcileDeps,
  auth: AccessTokenSource,
  calendar: ImportCalendar,
  window: Interval,
  lease: Pick<SyncLease, 'extend'>,
): Promise<ExternalBusyEvent[] | null> {
  const events: ExternalBusyEvent[] = [];
  let pageToken: string | undefined;
  do {
    const page = await deps.provider.listEventsPage(auth, calendar.externalId, {
      timeMin: window.start,
      timeMax: window.end,
      pageToken,
      showDeleted: true,
    });
    events.push(...page.events);
    if (events.length > deps.maxEvents) return null;
    if (!(await lease.extend())) throw new SyncLeaseLostError();
    pageToken = page.nextPageToken ?? undefined;
  } while (pageToken !== undefined);
  return events;
}

async function observe(
  deps: ReconcileDeps,
  auth: AccessTokenSource,
  calendar: ImportCalendar,
  booking: DriftBooking,
): Promise<GoogleObservation | null> {
  const event = await deps.provider.getEvent(auth, calendar.externalId, booking.externalEventId);
  if (event === null || event.status === 'cancelled') return { kind: 'gone' };
  if (event.start === null || event.end === null) return null;
  return {
    kind: 'present',
    start: event.start,
    end: event.end,
    bookingVersion: event.bookingVersion,
  };
}

/** The bookings written to this calendar vs their Google events (sequential: quota). */
async function checkBookings(
  deps: ReconcileDeps,
  auth: AccessTokenSource,
  calendar: ImportCalendar,
): Promise<DriftResult & { bookingsChecked: number }> {
  if (!calendar.isDestination) return { flagged: 0, cleared: 0, bookingsChecked: 0 };
  const bookings = await deps.syncState.upcomingDriftBookings(
    calendar.userId,
    deps.clock.now(),
    RECONCILE_BOOKING_LIMIT,
  );
  const pairs: { booking: DriftBooking; observed: GoogleObservation }[] = [];
  for (const booking of bookings) {
    const observed = await observe(deps, auth, calendar, booking);
    if (observed !== null) pairs.push({ booking, observed });
  }
  const settled = await settleDrift({ repository: deps.syncState, notify: deps.notify }, pairs);
  return { ...settled, bookingsChecked: bookings.length };
}

/**
 * Phase 9 M3 `reconcile-calendar`, the nightly backstop under the calendar's sync lock: a full
 * list of the window compared with the stored blocks (fixing what incremental sync missed, and
 * filling the day the window moved forward), then each upcoming booking's event re-read so moved
 * or deleted ones are flagged even without a notification.
 */
export async function reconcileCalendar(
  deps: ReconcileDeps,
  calendarId: string,
  lease: Pick<SyncLease, 'extend'>,
): Promise<ReconcileOutcome> {
  const calendar = await deps.repository.findCalendar(calendarId);
  if (calendar === null) return { status: 'skipped', reason: 'calendar_gone' };
  if (calendar.connectionStatus !== 'ACTIVE')
    return { status: 'skipped', reason: 'needs_reconnect' };

  const auth = deps.tokens.forConnection(calendar.connectionId);
  const window = importWindow(deps.clock.now(), deps.importDays);
  const fresh = await listWindow(deps, auth, calendar, window, lease);
  if (fresh === null) return { status: 'skipped', reason: 'too_many_events' };

  const stored = await deps.repository.busyBlocksInWindow(calendarId, window);
  const diff = diffBlocks(stored, fresh, window.end - DAY_MS);
  if (diff.upserts.length + diff.deletes.length > 0) {
    await deps.repository.applyBusyChanges(calendarId, diff.upserts, diff.deletes);
    await invalidateAvailability(deps.redis, calendar.userId);
  }
  const bookings = await checkBookings(deps, auth, calendar);
  return {
    status: 'reconciled',
    driftFixed: diff.driftFixed,
    extended: diff.extended,
    ...bookings,
  };
}

/** `reconcile` (daily): one `reconcile-calendar` per conflict calendar on a usable connection. */
export async function reconcileAll(
  deps: Pick<ReconcileDeps, 'repository' | 'queue' | 'clock'>,
): Promise<{ enqueued: number }> {
  const calendarIds = await deps.repository.refreshTargets();
  const now = deps.clock.now();
  await Promise.all(calendarIds.map((id) => enqueueReconcileCalendar(deps.queue, id, now)));
  return { enqueued: calendarIds.length };
}
