import { enqueueFullImport } from '@scheduler/jobs';

import type { Clock } from '../../lib/clock';

import type { CalendarSyncQueue } from './queue';
import type { CalendarSyncRepository } from './repository';

/** The 10-minute scheduler: one import per calendar that blocks time on an ACTIVE connection. */
export async function refreshAll(deps: {
  repository: CalendarSyncRepository;
  queue: CalendarSyncQueue;
  clock: Clock;
}) {
  const calendarIds = await deps.repository.refreshTargets();
  await Promise.all(
    calendarIds.map((id) => enqueueFullImport(deps.queue, id, 'scheduled', deps.clock.now())),
  );
  return { enqueued: calendarIds.length };
}
