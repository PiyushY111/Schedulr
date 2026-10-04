import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type { CalendarProvider, TokenManager } from '@scheduler/integrations';
import { enqueueIncrementalSync } from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';

import type { CalendarSyncQueue } from './queue';
import type { SyncStateRepository, WatchTarget } from './sync-state.repository';

/** Where Google posts notifications, under GOOGLE_WEBHOOK_BASE_URL. */
export const WATCH_ADDRESS_PATH = '/api/v1/webhooks-in/google/calendar';
/** Asked for; Google caps event channels (about a week) and its answer is what we store. */
export const WATCH_TTL_SECONDS = 7 * 24 * 60 * 60;
/** A channel this close to expiring is replaced (the M3 renewal job uses the same rule). */
export const WATCH_RENEW_BEFORE_MS = 24 * 60 * 60 * 1000;
const TOKEN_BYTES = 32;

export interface PushSyncSettings {
  /** GOOGLE_PUSH_SYNC_ENABLED (stands in for the deferred `google-push-sync` flag). */
  enabled: boolean;
  /** GOOGLE_WEBHOOK_BASE_URL. */
  webhookBaseUrl: string | undefined;
}

export interface WatchDeps {
  repository: Pick<SyncStateRepository, 'findWatchTarget' | 'setWatch' | 'clearWatch'>;
  provider: Pick<CalendarProvider, 'watchEvents' | 'stopChannel'>;
  tokens: Pick<TokenManager, 'forConnection'>;
  queue: CalendarSyncQueue;
  clock: Clock;
  push: PushSyncSettings;
}

export type WatchSkipReason =
  'disabled' | 'calendar_gone' | 'needs_reconnect' | 'not_watched' | 'active';

export type WatchStartOutcome =
  { status: 'watching'; expiresAt: number } | { status: 'skipped'; reason: WatchSkipReason };

/** Only calendars that block time are watched, and only through a usable connection. */
export function shouldWatch(
  target: WatchTarget | null,
  push: PushSyncSettings,
): WatchSkipReason | null {
  if (!push.enabled || push.webhookBaseUrl === undefined) return 'disabled';
  if (target === null) return 'calendar_gone';
  if (target.connectionStatus !== 'ACTIVE') return 'needs_reconnect';
  if (!target.checkConflicts) return 'not_watched';
  return null;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * `watch-start`: gives the calendar a push channel unless it has one that lasts more than a day.
 * The channel id is new every time (never reused); the token goes to Google and only its hash is
 * kept. Then an incremental sync closes the gap since the last poll. A Google error throws:
 * the job retries and the 10-minute polling keeps the calendar fresh meanwhile.
 */
export async function watchStart(deps: WatchDeps, calendarId: string): Promise<WatchStartOutcome> {
  const target = await deps.repository.findWatchTarget(calendarId);
  const skip = shouldWatch(target, deps.push);
  if (skip !== null || target === null)
    return { status: 'skipped', reason: skip ?? 'calendar_gone' };
  const previous = target.watch;
  if (previous !== null && previous.expiresAt - deps.clock.now() > WATCH_RENEW_BEFORE_MS) {
    return { status: 'skipped', reason: 'active' };
  }

  const auth = deps.tokens.forConnection(target.connectionId);
  const channelId = randomUUID();
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  const channel = await deps.provider.watchEvents(auth, target.externalId, {
    channelId,
    token,
    address: `${String(deps.push.webhookBaseUrl).replace(/\/+$/, '')}${WATCH_ADDRESS_PATH}`,
    ttlSeconds: WATCH_TTL_SECONDS,
  });
  await deps.repository.setWatch(calendarId, {
    channelId,
    resourceId: channel.resourceId,
    tokenHash: sha256(token),
    expiresAt: channel.expiresAt,
  });
  // Renewal: the new channel is live, so the old one can go (best effort: it expires anyway).
  if (previous !== null) {
    await deps.provider
      .stopChannel(auth, { channelId: previous.channelId, resourceId: previous.resourceId })
      .catch(() => undefined);
  }
  await enqueueIncrementalSync(deps.queue, calendarId);
  return { status: 'watching', expiresAt: channel.expiresAt };
}
