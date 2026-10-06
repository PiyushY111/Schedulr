import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';

import { fixedClock } from '../../../lib/clock';
import { pollCalendars } from '../poll';
import { renewChannels } from '../renew-channels';
import type { ExpiringWatch } from '../sync-state.repository';
import { WATCH_RENEW_BEFORE_MS } from '../watch-start';

/** Phase 9 M3: hourly channel renewal and the two polling schedules (decision D5). */
const NOW = fromIsoUtc('2026-10-04T12:00:00Z');
const A = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const B = '7d2c4a9e-1b3f-4e5a-8c6d-9f0a1b2c3d4e';
const C = '5f1e2d3c-4b5a-4c6d-8e7f-0a1b2c3d4e5f';

const expiring = (calendarId: string): ExpiringWatch => ({
  calendarId,
  userId: 'u1',
  channelId: 'ch',
  resourceId: 'r',
  tokenHash: 'h',
  expiresAt: NOW + 3_600_000,
});

function setup({
  enabled = true,
  url = 'https://hooks.example.com',
}: { enabled?: boolean; url?: string | null } = {}) {
  const syncState = {
    watchesExpiringBefore: vi.fn(() => Promise.resolve([expiring(A), expiring(B)])),
    unwatchedCalendars: vi.fn(() => Promise.resolve([B, C])),
    pollTargets: vi.fn((_now: number, watched: boolean) => Promise.resolve(watched ? [A] : [B, C])),
  };
  const queue = { name: 'calendar-sync' as const, add: vi.fn(() => Promise.resolve(undefined)) };
  const deps = {
    syncState,
    queue,
    clock: fixedClock(NOW),
    push: { enabled, webhookBaseUrl: url ?? undefined },
  };
  return { deps, syncState, queue };
}

const queued = (queue: ReturnType<typeof setup>['queue']) =>
  queue.add.mock.calls.map((call: unknown[]) => [
    call[0],
    (call[1] as { calendarId: string }).calendarId,
  ]);

describe('renew-channels', () => {
  it('replaces channels expiring within a day and opens missing ones, one watch-start each', async () => {
    const { deps, syncState, queue } = setup();

    const outcome = await renewChannels(deps);

    expect(syncState.watchesExpiringBefore).toHaveBeenCalledWith(
      NOW + WATCH_RENEW_BEFORE_MS,
      expect.any(Number),
    );
    expect(outcome).toEqual({ status: 'queued', renewing: 2, opening: 2 });
    // B is both expiring and listed as missing: one job (watch-start is deduplicated anyway).
    expect(queued(queue)).toHaveLength(3);
    expect(queued(queue)).toEqual(
      expect.arrayContaining([
        ['watch-start', A],
        ['watch-start', B],
        ['watch-start', C],
      ]),
    );
  });

  it('does nothing while push sync is off or has no public webhook URL', async () => {
    const off = setup({ enabled: false });
    const noUrl = setup({ url: null });

    expect(await renewChannels(off.deps)).toEqual({ status: 'skipped', reason: 'disabled' });
    expect(await renewChannels(noUrl.deps)).toEqual({ status: 'skipped', reason: 'disabled' });
    expect(off.queue.add).not.toHaveBeenCalled();
  });
});

describe('polling', () => {
  it('polls calendars without a healthy channel every 10 minutes (incremental, not a re-import)', async () => {
    const { deps, syncState, queue } = setup();

    expect(await pollCalendars(deps, false)).toEqual({ enqueued: 2 });
    expect(syncState.pollTargets).toHaveBeenCalledWith(NOW, false);
    expect(queued(queue)).toEqual([
      ['incremental', B],
      ['incremental', C],
    ]);
  });

  it('gives calendars with a healthy channel an hourly safety poll', async () => {
    const { deps, queue } = setup();

    expect(await pollCalendars(deps, true)).toEqual({ enqueued: 1 });
    expect(queued(queue)).toEqual([['incremental', A]]);
  });
});
