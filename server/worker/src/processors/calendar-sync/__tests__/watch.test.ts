import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { ProviderUnavailableError } from '@scheduler/integrations';
import type { TokenManager } from '@scheduler/integrations';

import { fixedClock } from '../../../lib/clock';
import type { CalendarWatch, SyncStateRepository, WatchTarget } from '../sync-state.repository';
import {
  WATCH_ADDRESS_PATH,
  WATCH_RENEW_BEFORE_MS,
  WATCH_TTL_SECONDS,
  watchStart,
} from '../watch-start';
import { watchStop } from '../watch-stop';

/** Phase 9 M1 watch jobs over in-memory fakes (the repository is covered against Postgres). */
const NOW = Date.UTC(2026, 9, 4, 12);
const CAL = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const BASE = 'https://hooks.example.com';

const target = (overrides: Partial<WatchTarget> = {}): WatchTarget => ({
  id: CAL,
  userId: 'u1',
  externalId: 'primary@example.com',
  connectionId: 'c1',
  connectionStatus: 'ACTIVE',
  checkConflicts: true,
  watch: null,
  ...overrides,
});

const activeWatch = (expiresAt: number): CalendarWatch => ({
  channelId: 'old-channel',
  resourceId: 'old-resource',
  tokenHash: 'h'.repeat(64),
  expiresAt,
});

function setup(found: WatchTarget | null, { enabled = true } = {}) {
  const repository = {
    findWatchTarget: vi.fn(() => Promise.resolve(found)),
    setWatch: vi.fn((_id: string, _watch: CalendarWatch) => Promise.resolve()),
    clearWatch: vi.fn(() => Promise.resolve()),
  };
  const provider = {
    watchEvents: vi.fn(() =>
      Promise.resolve({ resourceId: 'res-1', expiresAt: NOW + 86_400_000 * 7 }),
    ),
    stopChannel: vi.fn(() => Promise.resolve()),
  };
  const queue = { name: 'calendar-sync' as const, add: vi.fn(() => Promise.resolve(undefined)) };
  const auth = {
    getAccessToken: () => Promise.resolve('t'),
    forceRefresh: () => Promise.resolve('t'),
  };
  const tokens = { forConnection: vi.fn(() => auth) } as unknown as TokenManager;
  const deps = {
    repository: repository as unknown as Pick<
      SyncStateRepository,
      'findWatchTarget' | 'setWatch' | 'clearWatch'
    >,
    provider,
    tokens,
    queue,
    clock: fixedClock(NOW),
    push: { enabled, webhookBaseUrl: BASE },
  };
  return { deps, repository, provider, queue };
}

describe('watch-start', () => {
  it('opens a channel, stores only the token hash and Google’s expiry, then syncs once', async () => {
    const { deps, repository, provider, queue } = setup(target());

    const outcome = await watchStart(deps, CAL);

    expect(outcome).toMatchObject({ status: 'watching' });
    const [, , request] = provider.watchEvents.mock.calls[0] as unknown as [
      unknown,
      string,
      { channelId: string; token: string; address: string; ttlSeconds: number },
    ];
    expect(request.address).toBe(`${BASE}${WATCH_ADDRESS_PATH}`);
    expect(request.ttlSeconds).toBe(WATCH_TTL_SECONDS);
    expect(request.token).toMatch(/^[\w-]{43}$/);
    const [, stored] = repository.setWatch.mock.calls[0] ?? [];
    expect(stored).toEqual({
      channelId: request.channelId,
      resourceId: 'res-1',
      tokenHash: createHash('sha256').update(request.token).digest('hex'),
      expiresAt: NOW + 86_400_000 * 7,
    });
    expect(JSON.stringify(repository.setWatch.mock.calls)).not.toContain(request.token);
    expect(queue.add).toHaveBeenCalledWith('incremental', { calendarId: CAL }, expect.anything());
  });

  it('uses a new channel id every time', async () => {
    const first = setup(target());
    const second = setup(target());
    await watchStart(first.deps, CAL);
    await watchStart(second.deps, CAL);

    const id = (p: typeof first.provider) =>
      (p.watchEvents.mock.calls[0] as unknown as [unknown, string, { channelId: string }])[2]
        .channelId;
    expect(id(first.provider)).not.toBe(id(second.provider));
  });

  it('keeps a channel that is not close to expiring', async () => {
    const { deps, provider } = setup(
      target({ watch: activeWatch(NOW + WATCH_RENEW_BEFORE_MS + 1) }),
    );

    expect(await watchStart(deps, CAL)).toEqual({ status: 'skipped', reason: 'active' });
    expect(provider.watchEvents).not.toHaveBeenCalled();
  });

  it('replaces a channel about to expire and stops the old one afterwards', async () => {
    const { deps, provider } = setup(target({ watch: activeWatch(NOW + 1000) }));

    await watchStart(deps, CAL);

    expect(provider.stopChannel).toHaveBeenCalledWith(expect.anything(), {
      channelId: 'old-channel',
      resourceId: 'old-resource',
    });
  });

  it.each([
    ['push sync is off', target(), { enabled: false }, 'disabled'],
    ['the calendar is gone', null, {}, 'calendar_gone'],
    [
      'the connection needs reconnecting',
      target({ connectionStatus: 'NEEDS_RECONNECT' }),
      {},
      'needs_reconnect',
    ],
    ['the calendar does not block time', target({ checkConflicts: false }), {}, 'not_watched'],
  ] as const)('does nothing when %s', async (_name, found, options, reason) => {
    const { deps, provider } = setup(found, options);

    expect(await watchStart(deps, CAL)).toEqual({ status: 'skipped', reason });
    expect(provider.watchEvents).not.toHaveBeenCalled();
  });

  it('lets a Google failure surface for retry, leaving polling in charge', async () => {
    const { deps, repository, provider } = setup(target());
    provider.watchEvents.mockRejectedValueOnce(new ProviderUnavailableError());

    await expect(watchStart(deps, CAL)).rejects.toBeInstanceOf(ProviderUnavailableError);
    expect(repository.setWatch).not.toHaveBeenCalled();
  });
});

describe('watch-stop', () => {
  it('stops and clears a channel the calendar no longer needs', async () => {
    const { deps, repository, provider } = setup(
      target({ checkConflicts: false, watch: activeWatch(NOW + 1000) }),
    );

    expect(await watchStop(deps, CAL)).toEqual({ status: 'stopped' });
    expect(provider.stopChannel).toHaveBeenCalledWith(expect.anything(), {
      channelId: 'old-channel',
      resourceId: 'old-resource',
    });
    expect(repository.clearWatch).toHaveBeenCalledWith(CAL, 'old-channel');
  });

  it('keeps a channel the calendar still needs (toggled off and on again)', async () => {
    const { deps, provider } = setup(target({ watch: activeWatch(NOW + 1000) }));

    expect(await watchStop(deps, CAL)).toEqual({ status: 'skipped', reason: 'still_wanted' });
    expect(provider.stopChannel).not.toHaveBeenCalled();
  });

  it('clears locally without calling Google when the connection cannot be used', async () => {
    const { deps, repository, provider } = setup(
      target({ connectionStatus: 'NEEDS_RECONNECT', watch: activeWatch(NOW + 1000) }),
    );

    expect(await watchStop(deps, CAL)).toEqual({ status: 'stopped' });
    expect(provider.stopChannel).not.toHaveBeenCalled();
    expect(repository.clearWatch).toHaveBeenCalledWith(CAL, 'old-channel');
  });

  it('has nothing to do without a channel', async () => {
    const { deps } = setup(target({ checkConflicts: false }));

    expect(await watchStop(deps, CAL)).toEqual({ status: 'skipped', reason: 'no_channel' });
  });
});
