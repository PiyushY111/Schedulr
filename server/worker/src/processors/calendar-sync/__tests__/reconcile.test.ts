import { describe, expect, it, vi } from 'vitest';

import type {
  ExternalBusyEvent,
  ExternalEventRef,
  ListEventsPage,
  TokenManager,
} from '@scheduler/integrations';
import { DAY_MS, fromIsoUtc } from '@scheduler/scheduling';

import { fixedClock } from '../../../lib/clock';
import type { DriftBooking } from '../booking-drift';
import { diffBlocks, reconcileAll, reconcileCalendar } from '../reconcile';
import type { ReconcileDeps } from '../reconcile';
import type { ImportCalendar } from '../repository';

/** Phase 9 M3 nightly reconciliation over in-memory fakes. */
const at = fromIsoUtc;
const NOW = at('2026-10-04T03:30:00Z');
const CAL = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const OWNER = '7d2c4a9e-1b3f-4e5a-8c6d-9f0a1b2c3d4e';

const busy = (id: string, overrides: Partial<ExternalBusyEvent> = {}): ExternalBusyEvent => ({
  externalEventId: id,
  start: at('2026-10-05T10:00:00Z'),
  end: at('2026-10-05T11:00:00Z'),
  transparency: 'opaque',
  isAllDay: false,
  selfResponse: null,
  bookingId: null,
  ...overrides,
});

const ref = (overrides: Partial<ExternalEventRef> = {}): ExternalEventRef => ({
  externalEventId: 'sch1',
  htmlLink: '',
  status: 'confirmed',
  meetingUrl: null,
  conferenceStatus: 'none',
  contentHash: null,
  start: at('2026-10-06T10:00:00Z'),
  end: at('2026-10-06T10:30:00Z'),
  bookingVersion: 1,
  ...overrides,
});

const driftBooking = (overrides: Partial<DriftBooking> = {}): DriftBooking => ({
  id: 'b1',
  externalEventId: 'sch1',
  start: at('2026-10-06T10:00:00Z'),
  end: at('2026-10-06T10:30:00Z'),
  version: 1,
  needsAttention: null,
  ...overrides,
});

describe('diffBlocks', () => {
  const HORIZON = at('2026-12-31T00:00:00Z');

  it('adds missing blocks, removes extra ones, rewrites changed ones and leaves the rest', () => {
    const stored = [busy('same'), busy('extra'), busy('changed')];
    const fresh = [busy('same'), busy('changed', { transparency: 'transparent' }), busy('missing')];

    const diff = diffBlocks(stored, fresh, HORIZON);

    expect(diff.upserts.map((e) => e.externalEventId).sort()).toEqual(['changed', 'missing']);
    expect(diff.deletes).toEqual(['extra']);
    expect(diff.driftFixed).toBe(3);
    expect(diff.extended).toBe(0);
  });

  it('does not count events in the newly reached last day of the window as drift', () => {
    const newDay = busy('new-day', { start: HORIZON + 3_600_000, end: HORIZON + 7_200_000 });

    const diff = diffBlocks([], [newDay], HORIZON);

    expect(diff.upserts).toHaveLength(1);
    expect(diff).toMatchObject({ driftFixed: 0, extended: 1 });
  });
});

function setup(
  options: {
    calendar?: Partial<ImportCalendar>;
    pages?: ListEventsPage[];
    stored?: ExternalBusyEvent[];
    bookings?: DriftBooking[];
    events?: Record<string, ExternalEventRef | null>;
    maxEvents?: number;
  } = {},
) {
  const calendar: ImportCalendar = {
    id: CAL,
    userId: OWNER,
    externalId: 'jane@example.com',
    connectionId: 'c1',
    connectionStatus: 'ACTIVE',
    syncToken: 'token-1',
    isDestination: true,
    ...options.calendar,
  };
  const pages = [...(options.pages ?? [{ events: [], nextPageToken: null, nextSyncToken: 'x' }])];
  const repository = {
    findCalendar: vi.fn(() => Promise.resolve(calendar)),
    busyBlocksInWindow: vi.fn(() => Promise.resolve(options.stored ?? [])),
    applyBusyChanges: vi.fn(() => Promise.resolve()),
    refreshTargets: vi.fn(() => Promise.resolve([CAL, OWNER])),
  };
  const syncState = {
    upcomingDriftBookings: vi.fn(() => Promise.resolve(options.bookings ?? [])),
    markNeedsAttention: vi.fn((_id: string, _reason: string, _detail: unknown) =>
      Promise.resolve(true),
    ),
    clearNeedsAttention: vi.fn(() => Promise.resolve()),
  };
  const provider = {
    listEventsPage: vi.fn(() =>
      Promise.resolve(pages.shift() ?? { events: [], nextPageToken: null, nextSyncToken: null }),
    ),
    getEvent: vi.fn((_auth: unknown, _cal: string, eventId: string) =>
      Promise.resolve(options.events?.[eventId] ?? null),
    ),
  };
  const queue = { name: 'calendar-sync' as const, add: vi.fn(() => Promise.resolve(undefined)) };
  const redis = { incr: vi.fn(() => Promise.resolve(1)) };
  const notify = vi.fn(() => Promise.resolve());
  const lease = { extend: vi.fn(() => Promise.resolve(true)) };
  const auth = {
    getAccessToken: () => Promise.resolve('t'),
    forceRefresh: () => Promise.resolve('t'),
  };
  const deps: ReconcileDeps = {
    repository,
    syncState,
    provider,
    tokens: { forConnection: () => auth } as unknown as TokenManager,
    queue,
    redis,
    clock: fixedClock(NOW),
    importDays: 90,
    maxEvents: options.maxEvents ?? 10_000,
    notify,
  };
  return { deps, repository, syncState, provider, queue, redis, notify, lease };
}

describe('reconcileCalendar', () => {
  it('repairs blocks from a full list without touching the sync token, and bumps the cache', async () => {
    const { deps, lease, repository, redis, provider } = setup({
      pages: [
        { events: [busy('same')], nextPageToken: 'p2', nextSyncToken: null },
        { events: [busy('missing')], nextPageToken: null, nextSyncToken: 'ignored' },
      ],
      stored: [busy('same'), busy('extra')],
    });

    const outcome = await reconcileCalendar(deps, CAL, lease);

    expect(outcome).toMatchObject({ status: 'reconciled', driftFixed: 2 });
    expect(repository.applyBusyChanges).toHaveBeenCalledWith(CAL, [busy('missing')], ['extra']);
    expect(redis.incr).toHaveBeenCalledOnce();
    expect(provider.listEventsPage).toHaveBeenCalledTimes(2);
    expect(lease.extend).toHaveBeenCalled();
  });

  it('writes nothing and leaves the cache alone when Google and the database agree', async () => {
    const { deps, lease, repository, redis } = setup({
      pages: [{ events: [busy('same')], nextPageToken: null, nextSyncToken: 's' }],
      stored: [busy('same')],
    });

    const outcome = await reconcileCalendar(deps, CAL, lease);

    expect(outcome).toMatchObject({ status: 'reconciled', driftFixed: 0 });
    expect(repository.applyBusyChanges).not.toHaveBeenCalled();
    expect(redis.incr).not.toHaveBeenCalled();
  });

  it('checks each upcoming booking’s event: moved → MOVED, deleted → DELETED, restored → cleared', async () => {
    const { deps, lease, syncState, notify } = setup({
      bookings: [
        driftBooking({ id: 'moved', externalEventId: 'e-moved' }),
        driftBooking({ id: 'deleted', externalEventId: 'e-deleted' }),
        driftBooking({ id: 'cancelled', externalEventId: 'e-cancelled' }),
        driftBooking({
          id: 'restored',
          externalEventId: 'e-ok',
          needsAttention: 'GOOGLE_EVENT_DELETED',
        }),
      ],
      events: {
        'e-moved': ref({ start: at('2026-10-06T12:00:00Z'), end: at('2026-10-06T12:30:00Z') }),
        'e-deleted': null,
        'e-cancelled': ref({ status: 'cancelled' }),
        'e-ok': ref(),
      },
    });

    const outcome = await reconcileCalendar(deps, CAL, lease);

    expect(syncState.upcomingDriftBookings).toHaveBeenCalledWith(OWNER, NOW, expect.any(Number));
    expect(syncState.markNeedsAttention.mock.calls.map(([id, reason]) => [id, reason])).toEqual([
      ['moved', 'GOOGLE_EVENT_MOVED'],
      ['deleted', 'GOOGLE_EVENT_DELETED'],
      ['cancelled', 'GOOGLE_EVENT_DELETED'],
    ]);
    expect(syncState.clearNeedsAttention).toHaveBeenCalledWith('restored');
    expect(notify).toHaveBeenCalledTimes(3);
    expect(outcome).toMatchObject({ flagged: 3, cleared: 1, bookingsChecked: 4 });
  });

  it('checks bookings only on the calendar they are written to', async () => {
    const { deps, lease, syncState, provider } = setup({
      calendar: { isDestination: false },
      bookings: [driftBooking()],
    });

    await reconcileCalendar(deps, CAL, lease);

    expect(syncState.upcomingDriftBookings).not.toHaveBeenCalled();
    expect(provider.getEvent).not.toHaveBeenCalled();
  });

  it('keeps the blocks of a calendar too large to list', async () => {
    const { deps, lease, repository } = setup({
      pages: [{ events: [busy('a'), busy('b')], nextPageToken: null, nextSyncToken: null }],
      maxEvents: 1,
    });

    const outcome = await reconcileCalendar(deps, CAL, lease);

    expect(outcome).toEqual({ status: 'skipped', reason: 'too_many_events' });
    expect(repository.applyBusyChanges).not.toHaveBeenCalled();
  });

  it('skips a calendar whose connection needs reconnecting', async () => {
    const { deps, lease, provider } = setup({ calendar: { connectionStatus: 'NEEDS_RECONNECT' } });

    expect(await reconcileCalendar(deps, CAL, lease)).toEqual({
      status: 'skipped',
      reason: 'needs_reconnect',
    });
    expect(provider.listEventsPage).not.toHaveBeenCalled();
  });
});

describe('reconcileAll', () => {
  it('queues one reconciliation per conflict calendar, once per day', async () => {
    const { deps, queue } = setup();

    expect(await reconcileAll(deps)).toEqual({ enqueued: 2 });
    expect(queue.add).toHaveBeenCalledWith(
      'reconcile-calendar',
      { calendarId: CAL },
      expect.objectContaining({ jobId: `rec_${CAL}_${String(Math.floor(NOW / DAY_MS))}` }),
    );
  });
});
