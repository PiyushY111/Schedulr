import { enqueueWatchStart } from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';

import type { CalendarSyncQueue } from './queue';
import type { SyncStateRepository } from './sync-state.repository';
import { WATCH_RENEW_BEFORE_MS } from './watch-start';
import type { PushSyncSettings } from './watch-start';

/** Calendars handled per hourly run (the rest are next hour's: channels last a week). */
export const RENEW_BATCH = 500;

export interface RenewDeps {
  syncState: Pick<SyncStateRepository, 'watchesExpiringBefore' | 'unwatchedCalendars'>;
  queue: CalendarSyncQueue;
  clock: Clock;
  push: PushSyncSettings;
}

export type RenewOutcome =
  | { status: 'queued'; renewing: number; opening: number }
  | { status: 'skipped'; reason: 'disabled' };

/**
 * Phase 9 M3 `renew-channels` (hourly): a `watch-start` for every channel expiring within a day
 * and every conflict calendar without one (self-healing). `watch-start` opens the new channel,
 * stores it, and only then stops the old one; if it keeps failing, the channel expires and the
 * calendar falls back to 10-minute polling on its own.
 */
export async function renewChannels(deps: RenewDeps): Promise<RenewOutcome> {
  if (!deps.push.enabled || deps.push.webhookBaseUrl === undefined)
    return { status: 'skipped', reason: 'disabled' };
  const [expiring, missing] = await Promise.all([
    deps.syncState.watchesExpiringBefore(deps.clock.now() + WATCH_RENEW_BEFORE_MS, RENEW_BATCH),
    deps.syncState.unwatchedCalendars(RENEW_BATCH),
  ]);
  const calendarIds = new Set([...expiring.map((watch) => watch.calendarId), ...missing]);
  await Promise.all([...calendarIds].map((id) => enqueueWatchStart(deps.queue, id)));
  return { status: 'queued', renewing: expiring.length, opening: missing.length };
}
