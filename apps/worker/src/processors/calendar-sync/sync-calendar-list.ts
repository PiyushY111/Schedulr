import type { CalendarProvider, TokenManager } from '@scheduler/integrations';
import { enqueueFullImport } from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';

import type { CalendarSyncQueue } from './queue';
import type { CalendarSyncRepository } from './repository';

export interface ListSyncDeps {
  repository: CalendarSyncRepository;
  provider: Pick<CalendarProvider, 'listCalendars'>;
  tokens: TokenManager;
  queue: CalendarSyncQueue;
  clock: Clock;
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
  const reason = result.created > 0 ? 'initial' : 'scheduled';
  await Promise.all(
    result.conflictCalendarIds.map((id) =>
      enqueueFullImport(deps.queue, id, reason, deps.clock.now()),
    ),
  );
  return { status: 'synced' as const, ...result };
}
