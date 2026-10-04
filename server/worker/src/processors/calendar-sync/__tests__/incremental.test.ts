import { describe, expect, it, vi } from 'vitest';

import {
  ProviderReauthRequiredError,
  ProviderSyncTokenExpiredError,
  ProviderUnavailableError,
} from '@scheduler/integrations';
import type {
  ExternalBusyEvent,
  ExternalEventChange,
  ListChangesPage,
  TokenManager,
} from '@scheduler/integrations';
import { fromIsoUtc } from '@scheduler/scheduling';

import { fixedClock } from '../../../lib/clock';
import type { DriftBooking } from '../booking-drift';
import { incrementalSync } from '../incremental';
import type { IncrementalDeps } from '../incremental';
import type { ImportCalendar } from '../repository';
import { SyncLeaseLostError } from '../sync-lock';

/** Phase 9 M2 incremental sync over in-memory fakes (repositories are covered against Postgres). */
const at = fromIsoUtc;
const NOW = at('2026-10-04T12:00:00Z');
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

const upsert = (event: ExternalBusyEvent, bookingVersion: number | null = null) =>
  ({ type: 'upsert', event, bookingVersion }) as const satisfies ExternalEventChange;

const page = (
  changes: ExternalEventChange[],
  next: { pageToken?: string; syncToken?: string } = { syncToken: 'token-2' },
): ListChangesPage => ({
  changes,
  nextPageToken: next.pageToken ?? null,
  nextSyncToken: next.syncToken ?? null,
});

function setup(
  options: {
    calendar?: Partial<ImportCalendar> | null;
    pages?: (ListChangesPage | Error)[];
    bookings?: DriftBooking[];
  } = {},
) {
  const calendar: ImportCalendar | null =
    options.calendar === null
      ? null
      : {
          id: CAL,
          userId: OWNER,
          externalId: 'jane@example.com',
          connectionId: 'c1',
          connectionStatus: 'ACTIVE',
          syncToken: 'token-1',
          isDestination: true,
          ...options.calendar,
        };
  const blocks = new Map<string, ExternalBusyEvent>();
  const pages = [...(options.pages ?? [page([])])];
  const repository = {
    findCalendar: vi.fn(() => Promise.resolve(calendar)),
    applyBusyChanges: vi.fn(
      (_id: string, upserts: readonly ExternalBusyEvent[], deletes: readonly string[]) => {
        for (const id of deletes) blocks.delete(id);
        for (const event of upserts) blocks.set(event.externalEventId, event);
        return Promise.resolve();
      },
    ),
  };
  const syncState = {
    saveIncremental: vi.fn(() => Promise.resolve()),
    setSyncStatus: vi.fn(() => Promise.resolve()),
    findDriftBookings: vi.fn(() => Promise.resolve(options.bookings ?? [])),
    markNeedsAttention: vi.fn(() => Promise.resolve(true)),
    clearNeedsAttention: vi.fn(() => Promise.resolve()),
  };
  const provider = {
    listEventChanges: vi.fn(() => {
      const next = pages.shift() ?? page([]);
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    }),
  };
  const queue = { name: 'calendar-sync' as const, add: vi.fn(() => Promise.resolve(undefined)) };
  const redis = { incr: vi.fn(() => Promise.resolve(1)) };
  const notify = vi.fn(() => Promise.resolve());
  const lease = { extend: vi.fn(() => Promise.resolve(true)) };
  const auth = {
    getAccessToken: () => Promise.resolve('t'),
    forceRefresh: () => Promise.resolve('t'),
  };
  const deps: IncrementalDeps = {
    repository,
    syncState,
    provider,
    tokens: { forConnection: () => auth } as unknown as TokenManager,
    queue,
    redis,
    clock: fixedClock(NOW),
    importDays: 90,
    notify,
  };
  return { deps, repository, syncState, provider, queue, redis, notify, lease, blocks, pages };
}

describe('incremental sync', () => {
  it('applies a new busy event, bumps the availability cache, then stores the next token', async () => {
    const { deps, lease, blocks, redis, syncState, provider } = setup({
      pages: [page([upsert(busy('meeting'))])],
    });

    const outcome = await incrementalSync(deps, CAL, lease);

    expect(outcome).toMatchObject({ status: 'synced', upserted: 1, deleted: 0 });
    expect(provider.listEventChanges).toHaveBeenCalledWith(expect.anything(), 'jane@example.com', {
      syncToken: 'token-1',
      pageToken: undefined,
    });
    expect([...blocks.keys()]).toEqual(['meeting']);
    expect(redis.incr).toHaveBeenCalledWith(expect.stringContaining(OWNER));
    expect(syncState.saveIncremental).toHaveBeenCalledWith(CAL, 'token-2');
  });

  it('removes blocks for cancelled events', async () => {
    const { deps, lease, blocks } = setup({
      pages: [
        page([upsert(busy('a')), upsert(busy('b'))], { pageToken: 'p2' }),
        page([{ type: 'removed', externalEventId: 'a' }]),
      ],
    });

    await incrementalSync(deps, CAL, lease);

    expect([...blocks.keys()]).toEqual(['b']);
  });

  it('stores the token and leaves the cache alone when nothing changed', async () => {
    const { deps, lease, redis, syncState } = setup({ pages: [page([])] });

    const outcome = await incrementalSync(deps, CAL, lease);

    expect(outcome).toMatchObject({ status: 'synced', upserted: 0, deleted: 0 });
    expect(redis.incr).not.toHaveBeenCalled();
    expect(syncState.saveIncremental).toHaveBeenCalledWith(CAL, 'token-2');
  });

  it('keeps the old token when it fails after page 1; the rerun converges on the same state', async () => {
    const first = page([upsert(busy('a')), upsert(busy('b'))], { pageToken: 'p2' });
    const second = page([{ type: 'removed', externalEventId: 'a' }, upsert(busy('c'))]);
    const { deps, lease, blocks, syncState, pages } = setup({
      pages: [first, new ProviderUnavailableError()],
    });

    await expect(incrementalSync(deps, CAL, lease)).rejects.toBeInstanceOf(
      ProviderUnavailableError,
    );
    expect(syncState.saveIncremental).not.toHaveBeenCalled();

    pages.push(first, second);
    await incrementalSync(deps, CAL, lease);

    expect([...blocks.keys()].sort()).toEqual(['b', 'c']);
    expect(syncState.saveIncremental).toHaveBeenCalledOnce();
  });

  it('on a rejected token (410): marks the calendar resyncing and queues one full resync', async () => {
    const { deps, lease, syncState, queue } = setup({
      pages: [new ProviderSyncTokenExpiredError()],
    });

    const outcome = await incrementalSync(deps, CAL, lease);

    expect(outcome).toEqual({ status: 'resync_scheduled', reason: 'token_expired' });
    expect(syncState.setSyncStatus).toHaveBeenCalledWith(CAL, 'RESYNCING');
    expect(queue.add).toHaveBeenCalledWith(
      'full-resync',
      { calendarId: CAL },
      expect.objectContaining({ deduplication: { id: `resync_${CAL}` } }),
    );
    expect(syncState.saveIncremental).not.toHaveBeenCalled();
  });

  it('without a token yet, queues a full resync instead of calling Google', async () => {
    const { deps, lease, provider, queue } = setup({ calendar: { syncToken: null } });

    const outcome = await incrementalSync(deps, CAL, lease);

    expect(outcome).toEqual({ status: 'resync_scheduled', reason: 'no_token' });
    expect(provider.listEventChanges).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith('full-resync', { calendarId: CAL }, expect.anything());
  });

  it('skips a removed calendar or one whose connection needs reconnecting', async () => {
    const gone = setup({ calendar: null });
    const reconnect = setup({ calendar: { connectionStatus: 'NEEDS_RECONNECT' } });

    expect(await incrementalSync(gone.deps, CAL, gone.lease)).toEqual({
      status: 'skipped',
      reason: 'calendar_gone',
    });
    expect(await incrementalSync(reconnect.deps, CAL, reconnect.lease)).toEqual({
      status: 'skipped',
      reason: 'needs_reconnect',
    });
    expect(reconnect.provider.listEventChanges).not.toHaveBeenCalled();
  });

  it('lets invalid_grant through (the token manager already marked the connection)', async () => {
    const { deps, lease } = setup({ pages: [new ProviderReauthRequiredError()] });

    await expect(incrementalSync(deps, CAL, lease)).rejects.toBeInstanceOf(
      ProviderReauthRequiredError,
    );
  });

  it('stops without storing the token once the lock was lost mid-sync', async () => {
    const { deps, lease, syncState } = setup({
      pages: [page([upsert(busy('a'))], { pageToken: 'p2' }), page([])],
    });
    lease.extend.mockResolvedValueOnce(false);

    await expect(incrementalSync(deps, CAL, lease)).rejects.toBeInstanceOf(SyncLeaseLostError);
    expect(syncState.saveIncremental).not.toHaveBeenCalled();
  });

  it('flags a booking whose event was moved in Google, and tells the owner', async () => {
    const bookingId = '5f1e2d3c-4b5a-4c6d-8e7f-0a1b2c3d4e5f';
    const ours = busy('sch1', {
      bookingId,
      start: at('2026-10-06T15:00:00Z'),
      end: at('2026-10-06T15:30:00Z'),
    });
    const { deps, lease, syncState, notify } = setup({
      pages: [page([upsert(ours, 1)])],
      bookings: [
        {
          id: bookingId,
          externalEventId: 'sch1',
          start: at('2026-10-06T10:00:00Z'),
          end: at('2026-10-06T10:30:00Z'),
          version: 1,
          needsAttention: null,
        },
      ],
    });

    const outcome = await incrementalSync(deps, CAL, lease);

    expect(syncState.findDriftBookings).toHaveBeenCalledWith(OWNER, ['sch1']);
    expect(syncState.markNeedsAttention).toHaveBeenCalledWith(
      bookingId,
      'GOOGLE_EVENT_MOVED',
      expect.objectContaining({ googleStartUtc: '2026-10-06T15:00:00Z' }),
    );
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId, reason: 'GOOGLE_EVENT_MOVED' }),
    );
    expect(outcome).toMatchObject({ flagged: 1 });
  });
});
