import type { Queue } from 'bullmq';
import type { Logger } from 'pino';

export const SCHEDULER_IDS = {
  HEARTBEAT: 'maintenance:heartbeat',
  PURGE_DEAD_LETTERS: 'maintenance:purge-dead-letters',
  PURGE_EXPIRED_SESSIONS: 'maintenance:purge-expired-sessions',
  PURGE_VERIFICATION_TOKENS: 'maintenance:purge-verification-tokens',
  PURGE_DOMAIN_EVENTS: 'maintenance:purge-domain-events',
  HOLIDAYS_YEARLY: 'maintenance:holidays-yearly',
  PURGE_SLOT_HOLDS: 'maintenance:purge-slot-holds',
  RETIRE_ONE_OFFS: 'maintenance:retire-one-offs',
  APPROVAL_SWEEP: 'maintenance:approval-sweep',
  WAITLIST_SWEEP: 'maintenance:waitlist-sweep',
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

  // 5. Daily at 04:00 UTC: drop outbox rows published more than 7 days ago (Phase 6 M5)
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.PURGE_DOMAIN_EVENTS,
    { pattern: '0 4 * * *', tz: 'UTC' },
    { name: 'purge-domain-events', data: { olderThanDays: 7 } },
  );

  // 6. 1 December at 04:00 UTC: import next year's public holidays (Phase 9 M6)
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.HOLIDAYS_YEARLY,
    { pattern: '0 4 1 12 *', tz: 'UTC' },
    { name: 'holidays-yearly', data: {} },
  );

  // 7. Daily at 04:30 UTC: drop durable slot holds that ended more than 30 days ago (Phase 11 M1)
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.PURGE_SLOT_HOLDS,
    { pattern: '30 4 * * *', tz: 'UTC' },
    { name: 'purge-slot-holds', data: { olderThanDays: 30 } },
  );

  // 8. Daily at 04:45 UTC: retire hidden events of one-offs that expired unused (Phase 11 M3)
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.RETIRE_ONE_OFFS,
    { pattern: '45 4 * * *', tz: 'UTC' },
    { name: 'retire-one-offs', data: {} },
  );

  // 9. Every 10 minutes: expire overdue requests whose expiry job was lost (Phase 12 M2)
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.APPROVAL_SWEEP,
    { every: 10 * 60 * 1000 },
    { name: 'approval-sweep', data: {} },
  );

  // 10. Every 5 minutes: expire waitlist offers whose expiry job was lost (Phase 13 M6)
  await maintenanceQueue.upsertJobScheduler(
    SCHEDULER_IDS.WAITLIST_SWEEP,
    { every: 5 * 60 * 1000 },
    { name: 'waitlist-sweep', data: {} },
  );

  logger.info(
    { schedulers: Object.values(SCHEDULER_IDS) },
    'Registered repeatable maintenance schedulers',
  );
}

export const CALENDAR_REFRESH_SCHEDULER_ID = 'calendar-sync:refresh-all';
/** Phase 9 M3 (decision D5 and the renewal/reconciliation backstops). */
export const CALENDAR_RENEW_SCHEDULER_ID = 'calendar-sync:renew-channels';
export const CALENDAR_SAFETY_POLL_SCHEDULER_ID = 'calendar-sync:safety-poll';
export const CALENDAR_RECONCILE_SCHEDULER_ID = 'calendar-sync:reconcile';
const HOUR_MS = 60 * 60_000;

/**
 * Calendar sync schedules. `refresh-all` (every BUSY_REFRESH_INTERVAL_MIN, Phase 5) polls the
 * calendars without a healthy push channel; Phase 9 adds hourly channel renewal, an hourly safety
 * poll for watched calendars, and the nightly reconciliation at 03:30 UTC.
 */
export async function registerCalendarSchedulers(
  calendarSyncQueue: Pick<Queue, 'upsertJobScheduler'>,
  intervalMin: number,
  logger: Logger,
): Promise<void> {
  await calendarSyncQueue.upsertJobScheduler(
    CALENDAR_REFRESH_SCHEDULER_ID,
    { every: intervalMin * 60_000 },
    { name: 'refresh-all', data: {} },
  );
  await calendarSyncQueue.upsertJobScheduler(
    CALENDAR_RENEW_SCHEDULER_ID,
    { every: HOUR_MS },
    { name: 'renew-channels', data: {} },
  );
  await calendarSyncQueue.upsertJobScheduler(
    CALENDAR_SAFETY_POLL_SCHEDULER_ID,
    { every: HOUR_MS },
    { name: 'safety-poll', data: {} },
  );
  await calendarSyncQueue.upsertJobScheduler(
    CALENDAR_RECONCILE_SCHEDULER_ID,
    { pattern: '30 3 * * *', tz: 'UTC' },
    { name: 'reconcile', data: {} },
  );
  logger.info(
    {
      schedulers: [
        CALENDAR_REFRESH_SCHEDULER_ID,
        CALENDAR_RENEW_SCHEDULER_ID,
        CALENDAR_SAFETY_POLL_SCHEDULER_ID,
        CALENDAR_RECONCILE_SCHEDULER_ID,
      ],
      intervalMin,
    },
    'Registered the calendar sync schedulers',
  );
}

export const OUTBOX_RELAY_SCHEDULER_ID = 'domain-events:relay';
/** The safety net under the API's nudge: side effects start within 2 s even if a nudge is lost. */
export const OUTBOX_RELAY_EVERY_MS = 2000;

export async function registerOutboxRelay(domainEventsQueue: Queue, logger: Logger): Promise<void> {
  await domainEventsQueue.upsertJobScheduler(
    OUTBOX_RELAY_SCHEDULER_ID,
    { every: OUTBOX_RELAY_EVERY_MS },
    { name: 'relay', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
  );
  logger.info(
    { scheduler: OUTBOX_RELAY_SCHEDULER_ID, everyMs: OUTBOX_RELAY_EVERY_MS },
    'Registered the outbox relay',
  );
}

export const EMAIL_SWEEP_SCHEDULER_ID = 'email:sweep-outbox';
/** Phase 7 M1: orphaned QUEUED / DEFERRED / stuck SENDING messages are re-enqueued within ~2 min. */
export const EMAIL_SWEEP_EVERY_MS = 60_000;

export async function registerEmailSweeper(emailQueue: Queue, logger: Logger): Promise<void> {
  await emailQueue.upsertJobScheduler(
    EMAIL_SWEEP_SCHEDULER_ID,
    { every: EMAIL_SWEEP_EVERY_MS },
    { name: 'sweep-outbox', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
  );
  logger.info(
    { scheduler: EMAIL_SWEEP_SCHEDULER_ID, everyMs: EMAIL_SWEEP_EVERY_MS },
    'Registered the email outbox sweeper',
  );
}

export const REMINDER_RECOVERY_SCHEDULER_ID = 'reminders:recover';
/** Phase 7 M7: reminders Redis lost are back within 15 minutes. */
export const REMINDER_RECOVERY_EVERY_MS = 15 * 60_000;
/** The run on worker boot (a fixed id: concurrent boots queue it once). */
export const REMINDER_RECOVERY_BOOT_JOB_ID = 'recover-boot';

export async function registerReminderRecovery(
  remindersQueue: Queue,
  logger: Logger,
): Promise<void> {
  await remindersQueue.upsertJobScheduler(
    REMINDER_RECOVERY_SCHEDULER_ID,
    { every: REMINDER_RECOVERY_EVERY_MS },
    { name: 'recover', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
  );
  await remindersQueue.add(
    'recover',
    {},
    { jobId: REMINDER_RECOVERY_BOOT_JOB_ID, removeOnComplete: true, removeOnFail: true },
  );
  logger.info(
    { scheduler: REMINDER_RECOVERY_SCHEDULER_ID, everyMs: REMINDER_RECOVERY_EVERY_MS },
    'Registered reminder recovery (and queued a run for this boot)',
  );
}

export const PUSH_CLEANUP_SCHEDULER_ID = 'push-cleanup';

/** Phase 10 M4: daily at 04:15 UTC, drop push subscriptions that expired or keep failing. */
export async function registerPushCleanup(
  notificationsQueue: Queue,
  logger: Logger,
): Promise<void> {
  await notificationsQueue.upsertJobScheduler(
    PUSH_CLEANUP_SCHEDULER_ID,
    { pattern: '15 4 * * *', tz: 'UTC' },
    { name: 'push-cleanup', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
  );
  logger.info({ scheduler: PUSH_CLEANUP_SCHEDULER_ID }, 'Registered push subscription cleanup');
}

export const DIGEST_RECONCILE_SCHEDULER_ID = 'maintenance:digest-reconcile';
/** The run on worker boot (a fixed id: concurrent boots queue it once). */
export const DIGEST_RECONCILE_BOOT_JOB_ID = 'digest-reconcile-boot';

/**
 * Phase 10 M5: the owners' agenda/summary schedulers are rebuilt from the database nightly
 * (02:45 UTC) and on boot, so a Redis flush or a missed sync costs at most one digest.
 */
export async function registerDigestReconcile(
  maintenanceQueue: Pick<Queue, 'upsertJobScheduler' | 'add'>,
  logger: Logger,
): Promise<void> {
  await maintenanceQueue.upsertJobScheduler(
    DIGEST_RECONCILE_SCHEDULER_ID,
    { pattern: '45 2 * * *', tz: 'UTC' },
    { name: 'digest-reconcile', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
  );
  await maintenanceQueue.add(
    'digest-reconcile',
    {},
    { jobId: DIGEST_RECONCILE_BOOT_JOB_ID, removeOnComplete: true, removeOnFail: true },
  );
  logger.info(
    { scheduler: DIGEST_RECONCILE_SCHEDULER_ID },
    'Registered digest scheduler reconcile (and queued a run for this boot)',
  );
}

export const EMAIL_STATS_SCHEDULER_ID = 'email-stats:rollup';
/** Phase 10 M7: today's and yesterday's numbers, then the alert rules. */
export const EMAIL_STATS_EVERY_MS = 15 * 60_000;

export async function registerEmailStatsRollup(
  maintenanceQueue: Pick<Queue, 'upsertJobScheduler'>,
  logger: Logger,
): Promise<void> {
  await maintenanceQueue.upsertJobScheduler(
    EMAIL_STATS_SCHEDULER_ID,
    { every: EMAIL_STATS_EVERY_MS },
    { name: 'email-stats-rollup', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
  );
  logger.info(
    { scheduler: EMAIL_STATS_SCHEDULER_ID, everyMs: EMAIL_STATS_EVERY_MS },
    'Registered the email stats rollup',
  );
}

export const EMAIL_RETENTION_SCHEDULER_ID = 'email:retention';

/** Phase 10 M8 (D7): drop email bodies past EMAIL_BODY_RETENTION_DAYS, daily at 03:30 UTC. */
export async function registerEmailRetention(
  maintenanceQueue: Pick<Queue, 'upsertJobScheduler'>,
  logger: Logger,
): Promise<void> {
  await maintenanceQueue.upsertJobScheduler(
    EMAIL_RETENTION_SCHEDULER_ID,
    { pattern: '30 3 * * *', tz: 'UTC' },
    {
      name: 'email-body-retention',
      data: {},
      opts: { removeOnComplete: true, removeOnFail: 100 },
    },
  );
  logger.info(
    { scheduler: EMAIL_RETENTION_SCHEDULER_ID },
    'Registered the email body retention job',
  );
}

export const POLL_RECONCILE_SCHEDULER_ID = 'maintenance:poll-reconcile';
/** Phase 11 M5: poll jobs lost with Redis are back within 15 minutes. */
export const POLL_RECONCILE_EVERY_MS = 15 * 60_000;
/** The run on worker boot (a fixed id: concurrent boots queue it once). */
export const POLL_RECONCILE_BOOT_JOB_ID = 'poll-reconcile-boot';

export async function registerPollReconcile(
  maintenanceQueue: Queue,
  logger: Logger,
): Promise<void> {
  await maintenanceQueue.upsertJobScheduler(
    POLL_RECONCILE_SCHEDULER_ID,
    { every: POLL_RECONCILE_EVERY_MS },
    { name: 'poll-reconcile', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
  );
  await maintenanceQueue.add(
    'poll-reconcile',
    {},
    { jobId: POLL_RECONCILE_BOOT_JOB_ID, removeOnComplete: true, removeOnFail: true },
  );
  logger.info(
    { scheduler: POLL_RECONCILE_SCHEDULER_ID, everyMs: POLL_RECONCILE_EVERY_MS },
    'Registered poll reconcile (and queued a run for this boot)',
  );
}
