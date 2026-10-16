import { enqueueIncrementalSync } from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';

import type { CalendarSyncQueue } from './queue';
import type { SyncStateRepository } from './sync-state.repository';

export interface PollDeps {
  syncState: Pick<SyncStateRepository, 'pollTargets'>;
  queue: CalendarSyncQueue;
  clock: Clock;
}

/**
 * Phase 9 M3 polling (decision D5), an incremental sync per calendar: `refresh-all` (every
 * 10 minutes) for calendars without a healthy push channel, `safety-poll` (hourly) for those
 * with one, in case a notification was lost.
 */
export async function pollCalendars(
  deps: PollDeps,
  watched: boolean,
): Promise<{ enqueued: number }> {
  const calendarIds = await deps.syncState.pollTargets(deps.clock.now(), watched);
  await Promise.all(calendarIds.map((id) => enqueueIncrementalSync(deps.queue, id)));
  return { enqueued: calendarIds.length };
}
