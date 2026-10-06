import { describe, expect, it, vi } from 'vitest';

import type { ExternalBusyEvent, ListEventsPage, TokenManager } from '@scheduler/integrations';
import { fromIsoUtc } from '@scheduler/scheduling';

import { fixedClock } from '../../../lib/clock';
import { fullResync } from '../full-resync';
import type { FullResyncDeps } from '../full-resync';

/** Phase 9 M2: 410 recovery re-imports the window in one swap and takes a fresh token. */
const NOW = fromIsoUtc('2026-10-04T12:00:00Z');
const CAL = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';

const busy = (id: string): ExternalBusyEvent => ({
  externalEventId: id,
  start: fromIsoUtc('2026-10-05T10:00:00Z'),
  end: fromIsoUtc('2026-10-05T11:00:00Z'),
  transparency: 'opaque',
  isAllDay: false,
  selfResponse: null,
  bookingId: null,
  blockId: null,
});

function setup(pages: ListEventsPage[], maxEvents = 100) {
  const calls: string[] = [];
  const repository = {
    findCalendar: vi.fn(() =>
      Promise.resolve({
        id: CAL,
        userId: 'owner',
        externalId: 'jane@example.com',
        connectionId: 'c1',
        connectionStatus: 'ACTIVE' as const,
        syncToken: null,
        isDestination: false,
      }),
    ),
    replaceBusyBlocks: vi.fn(() => {
      calls.push('replace');
      return Promise.resolve();
    }),
    setSyncError: vi.fn(() => Promise.resolve()),
  };
  const syncState = {
    setSyncStatus: vi.fn((_id: string, status: string) => {
      calls.push(status);
      return Promise.resolve();
    }),
  };
  const remaining = [...pages];
  const provider = {
    listEventsPage: vi.fn(() => {
      calls.push('list');
      return Promise.resolve(
        remaining.shift() ?? { events: [], nextPageToken: null, nextSyncToken: null },
      );
    }),
  };
  const auth = {
    getAccessToken: () => Promise.resolve('t'),
    forceRefresh: () => Promise.resolve('t'),
  };
  const deps = {
    repository,
    syncState,
    provider,
    tokens: { forConnection: () => auth } as unknown as TokenManager,
    redis: { incr: vi.fn(() => Promise.resolve(1)) },
    clock: fixedClock(NOW),
    importDays: 90,
    maxEvents,
  } as unknown as FullResyncDeps;
  return { deps, repository, syncState, calls };
}

describe('full resync', () => {
  it('collects every page first, then swaps all blocks and the new token in one write', async () => {
    const { deps, repository, calls } = setup([
      { events: [busy('a')], nextPageToken: 'p2', nextSyncToken: null },
      { events: [busy('b')], nextPageToken: null, nextSyncToken: 'fresh' },
    ]);

    const outcome = await fullResync(deps, CAL);

    expect(outcome).toEqual({ status: 'imported', events: 2 });
    // RESYNCING first; the old blocks stay until the single replace (no slot opens meanwhile).
    expect(calls).toEqual(['RESYNCING', 'list', 'list', 'replace']);
    expect(repository.replaceBusyBlocks).toHaveBeenCalledWith(
      CAL,
      expect.anything(),
      [busy('a'), busy('b')],
      'fresh',
    );
  });

  it('keeps the old blocks and records an error for a calendar too large to import', async () => {
    const { deps, repository, syncState } = setup(
      [{ events: [busy('a'), busy('b')], nextPageToken: null, nextSyncToken: 's' }],
      1,
    );

    const outcome = await fullResync(deps, CAL);

    expect(outcome).toEqual({ status: 'skipped', reason: 'too_many_events' });
    expect(repository.replaceBusyBlocks).not.toHaveBeenCalled();
    expect(syncState.setSyncStatus).toHaveBeenLastCalledWith(CAL, 'ERROR', 'too_many_events');
  });
});
