import type { Queue } from 'bullmq';
import type { Logger } from 'pino';

export const SCHEDULER_IDS = {
  HEARTBEAT: 'maintenance:heartbeat',
  PURGE_DEAD_LETTERS: 'maintenance:purge-dead-letters',
  PURGE_EXPIRED_SESSIONS: 'maintenance:purge-expired-sessions',
  PURGE_VERIFICATION_TOKENS: 'maintenance:purge-verification-tokens',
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

  // 3. Daily at 03:30 UTC: drop sessions expired or revoked more than 30 days ago
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.PURGE_EXPIRED_SESSIONS,
    { pattern: '30 3 * * *', tz: 'UTC' },
    {
      name: 'purge-expired-sessions',
      data: { olderThanDays: 30 },
    },
  );

  // 4. Daily at 03:45 UTC: drop verification tokens used or expired more than 7 days ago
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.PURGE_VERIFICATION_TOKENS,
    { pattern: '45 3 * * *', tz: 'UTC' },
    {
      name: 'purge-verification-tokens',
      data: { olderThanDays: 7 },
    },
  );

  logger.info(
    { schedulers: Object.values(SCHEDULER_IDS) },
    'Registered repeatable maintenance schedulers',
  );
}

export const CALENDAR_REFRESH_SCHEDULER_ID = 'calendar-sync:refresh-all';

/** Every BUSY_REFRESH_INTERVAL_MIN: re-import busy time for every conflict calendar (M4). */
export async function registerCalendarSchedulers(
  calendarSyncQueue: Queue,
  intervalMin: number,
  logger: Logger,
): Promise<void> {
  await calendarSyncQueue.upsertJobScheduler(
    CALENDAR_REFRESH_SCHEDULER_ID,
    { every: intervalMin * 60_000 },
    { name: 'refresh-all', data: {} },
  );
  logger.info(
    { scheduler: CALENDAR_REFRESH_SCHEDULER_ID, intervalMin },
    'Registered the calendar refresh scheduler',
  );
}
