import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';
import type { CalendarProvider, TokenManager } from '@scheduler/integrations';
import { enqueueFullImport, enqueueWatchStart } from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';

import type { CalendarSyncQueue } from './queue';
import type { CalendarSyncRepository } from './repository';

export interface ListSyncDeps {
  repository: CalendarSyncRepository;
  provider: Pick<CalendarProvider, 'listCalendars'>;
  tokens: TokenManager;
  queue: CalendarSyncQueue;
  redis: Pick<Redis, 'incr'>;
  clock: Clock;
  /** Phase 9: when on, every round also makes sure conflict calendars keep a push channel. */
  push?: { enabled: boolean };
}

/** Mirrors the connection's calendars, then imports every calendar that blocks time. */
export async function syncCalendarList(deps: ListSyncDeps, connectionId: string) {
  const connection = await deps.repository.findConnection(connectionId);
  if (connection === null)
    return { status: 'skipped' as const, reason: 'connection_gone' as const };
  if (connection.status !== 'ACTIVE')
    return { status: 'skipped' as const, reason: 'needs_reconnect' as const };

  const calendars = await deps.provider.listCalendars(deps.tokens.forConnection(connectionId));
  const result = await deps.repository.syncCalendarList(connection, calendars);
  // Dropped calendars took their busy time with them: recompute cached slots.
  if (result.removed > 0) await invalidateAvailability(deps.redis, connection.userId);
  const reason = result.created > 0 ? 'initial' : 'scheduled';
  await Promise.all(
    result.conflictCalendarIds.map((id) =>
      enqueueFullImport(deps.queue, id, reason, deps.clock.now()),
    ),
  );
  // Self-healing: a healthy channel makes the job a no-op; a lost one is re-opened.
  if (deps.push?.enabled === true) {
    await Promise.all(result.conflictCalendarIds.map((id) => enqueueWatchStart(deps.queue, id)));
  }
  return { status: 'synced' as const, ...result };
}
