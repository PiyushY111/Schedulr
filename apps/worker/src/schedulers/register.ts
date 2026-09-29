import type { Queue } from 'bullmq';
import type { Logger } from 'pino';

export const SCHEDULER_IDS = {
  HEARTBEAT: 'maintenance:heartbeat',
  PURGE_DEAD_LETTERS: 'maintenance:purge-dead-letters',
} as const;

export async function registerSchedulers(maintenanceQueue: Queue, logger: Logger): Promise<void> {
  // 1. Heartbeat every 5 minutes
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.HEARTBEAT,
    { every: 5 * 60 * 1000 },
    {
      name: 'heartbeat',
      data: {},
    },
  );

  // 2. Daily purge at 03:00 UTC (keeps dead-letters for 30 days)
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.PURGE_DEAD_LETTERS,
    { pattern: '0 3 * * *', tz: 'UTC' },
    {
      name: 'purge-dead-letters',
      data: { olderThanDays: 30 },
    },
  );

  logger.info(
    { schedulers: Object.values(SCHEDULER_IDS) },
    'Registered repeatable maintenance schedulers',
  );
}
