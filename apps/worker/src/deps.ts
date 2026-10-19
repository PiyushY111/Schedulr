import type { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';
import {
  createEmailQueue,
  createOutboxSweeper,
  createReminderQueue,
  createReminderScheduler,
  createSendEmail,
  createSendLockProbe,
  createEmailTracker,
  createTemplateCustomizer,
  templateRenderer,
} from '@scheduler/email-engine';
import { createPrismaReminderStore } from '@scheduler/email-engine/reminder-store';
import { createPrismaEmailStore } from '@scheduler/email-engine/store';
import { createDateHolidaysProvider } from '@scheduler/integrations';
import {
  createQueue,
  createRedisConnection,
  enqueueAvailabilityInvalidate,
  enqueueBookingEmail,
  enqueueCalendarCancel,
  enqueueCalendarUpsert,
  enqueueEnsureMeetLink,
  enqueuePush,
  enqueueWaitlistOffer,
  QUEUE_NAMES,
  QueueName,
  schedulePollJobs,
  scheduleWaitlistExpiry,
  waitForRedis,
  WORKER_QUEUE_NAMES,
} from '@scheduler/jobs';
import type {
  EmailQueueLike,
  NotificationsQueueLike,
  PollJobsQueueLike,
  RemindersQueueLike,
  WaitlistJobsQueueLike,
} from '@scheduler/jobs';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import type { WorkerEnv } from '@scheduler/shared/env';

import { createWorkerCalendarBackend } from './calendar-backend';
import { systemClock } from './lib/clock';
import { createDatabase, type Database } from './lib/db';
import { createLogger, type Logger } from './logger';
import { createAdminEmailJobs } from './mail/admin-email';
import { createAdminEmailRepository } from './mail/admin-email.repository';
import { createAttentionNotifier } from './mail/attention-email';
import { createNotificationTemplateRepository } from './mail/notification-template.repository';
import { createOperatorsRepository } from './mail/operators.repository';
import { sendPollEmail } from './mail/poll-email';
import { createTrackingPolicy } from './mail/tracking-policy.repository';
import {
  createEmailProcessor,
  createMaintenanceProcessor,
  createRemindersProcessor,
} from './processors';
import { createApprovalJobs } from './processors/approvals/approvals';
import { createApprovalsRepository } from './processors/approvals/approvals.repository';
import { createBookingEffectsRepository } from './processors/booking-effects/repository';
import { createBookingWriteSink } from './processors/booking-effects/sink';
import { createBookingEmailHandler } from './processors/booking-email';
import { createCalendarSyncProcessor } from './processors/calendar-sync/processor';
import type { CalendarSyncQueue } from './processors/calendar-sync/queue';
import { createCalendarSyncRepository } from './processors/calendar-sync/repository';
import { createSyncLock } from './processors/calendar-sync/sync-lock';
import { createSyncStateRepository } from './processors/calendar-sync/sync-state.repository';
import { createCalendarWriter } from './processors/calendar-write/calendar-writer';
import { createCalendarWriteProcessor } from './processors/calendar-write/processor';
import { createDestinationRepository } from './processors/calendar-write/repository';
import { createDigestJobs } from './processors/digests/digests';
import { createDigestRepository } from './processors/digests/digests.repository';
import { createEmailRetention } from './processors/email-retention/email-retention';
import { createEmailRetentionRepository } from './processors/email-retention/email-retention.repository';
import { createAlertNotifier } from './processors/email-stats/alert-notifier';
import { createEmailStats } from './processors/email-stats/email-stats';
import { createEmailStatsRepository } from './processors/email-stats/email-stats.repository';
import { createHoldJobs } from './processors/holds/holds';
import { createHoldJobsRepository } from './processors/holds/holds.repository';
import { createHolidaysYearly } from './processors/maintenance/holidays-yearly';
import { createHolidaysYearlyRepository } from './processors/maintenance/holidays-yearly.repository';
import { createRetireOneOffs } from './processors/one-offs/retire-one-offs';
import { createRetireOneOffsRepository } from './processors/one-offs/retire-one-offs.repository';
import { createOutboxRelayProcessor } from './processors/outbox-relay';
import { createPollLifecycle } from './processors/polls/poll-lifecycle';
import { createPollLifecycleRepository } from './processors/polls/poll-lifecycle.repository';
import { createPushProcessor } from './processors/push/processor';
import type { PushSender } from './processors/push/processor';
import { createPushRepository } from './processors/push/push.repository';
import { createPushSink } from './processors/push/sink';
import { createWebPushSender } from './processors/push/web-push-sender';
import { createWaitlistJobs } from './processors/waitlist/waitlist';
import { createWaitlistJobsRepository } from './processors/waitlist/waitlist.repository';
import {
  registerCalendarSchedulers,
  registerEmailSweeper,
  registerReminderRecovery,
  registerOutboxRelay,
  registerDigestReconcile,
  registerEmailStatsRollup,
  registerEmailRetention,
  registerPollReconcile,
  registerPushCleanup,
  registerSchedulers,
} from './schedulers/register';
import type { Closer } from './shutdown';
import { createWorker, type JobProcessor } from './worker-factory';

/** Queues that talk to Google: few at a time, and at most 10 jobs a second. */
const QUEUE_OPTIONS: Partial<
  Record<QueueName, { concurrency: number; limiter: { max: number; duration: number } }>
> = {
  [QueueName.CALENDAR_SYNC]: { concurrency: 3, limiter: { max: 10, duration: 1000 } },
  [QueueName.CALENDAR_WRITE]: { concurrency: 3, limiter: { max: 10, duration: 1000 } },
};

export interface WorkerRuntimeDeps {
  env: WorkerEnv;
  logger: Logger;
  prisma: Database;
  redisWorker: Redis;
  redisProducer: Redis;
  queues: Map<QueueName, Queue>;
  workers: Map<QueueName, Worker>;
  closers: readonly Closer[];
  /** Fails if Redis or Postgres is unreachable. BullMQ may already be connecting the Redis clients. */
  connect(timeoutMs: number): Promise<void>;
  startSchedulers(): Promise<void>;
}

export function buildWorkerDeps(env: WorkerEnv): WorkerRuntimeDeps {
  const logger = createLogger(env);
  const prisma = createDatabase(env);

  const redisWorker = createRedisConnection(env.REDIS_URL, 'worker', 'worker');
  const redisProducer = createRedisConnection(env.REDIS_URL, 'producer', 'worker-schedulers');

  redisWorker.on('error', (err: Error) => {
    logger.warn({ err }, 'Worker Redis connection error');
  });

  redisProducer.on('error', (err: Error) => {
    logger.warn({ err }, 'Producer Redis connection error');
  });

  const queues = new Map<QueueName, Queue>();
  for (const name of QUEUE_NAMES) {
    queues.set(name, createQueue(name, redisProducer));
  }

  const clock = systemClock;
  const cipher = createTokenCipher(
    parseKeyring(env.TOKEN_ENCRYPTION_KEYS, env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID),
  );
  const calendarSyncRepository = createCalendarSyncRepository(prisma, clock);
  const calendar = createWorkerCalendarBackend({
    env,
    redis: redisProducer,
    clock,
    cipher,
    tokenStore: calendarSyncRepository.tokenStore,
  });
  const calendarSyncQueue = queues.get(QueueName.CALENDAR_SYNC) as CalendarSyncQueue | undefined;
  if (calendarSyncQueue === undefined) throw new Error('Calendar-sync queue not initialized');

  const calendarWriteQueue = queues.get(QueueName.CALENDAR_WRITE) as
    { readonly name: 'calendar-write'; add: Queue['add'] } | undefined;
  if (calendarWriteQueue === undefined) throw new Error('Calendar-write queue not initialized');
  const bookingEffects = createBookingEffectsRepository(prisma, clock);
  const queueFor = <N extends QueueName>(name: N) => {
    const queue = queues.get(name);
    if (queue === undefined) throw new Error(`${name} queue not initialized`);
    return queue as unknown as { readonly name: N; add: Queue['add'] };
  };
  // Phase 13 M6: offers, expiries and the sweep run on the maintenance queue.
  const waitlistQueue = queueFor(QueueName.MAINTENANCE) as unknown as WaitlistJobsQueueLike;
  // Phase 7: mail is stored through the engine here and delivered by apps/mailer.
  const emailStore = createPrismaEmailStore(prisma);
  const deliveryQueue = createEmailQueue(
    queueFor(QueueName.EMAIL_DELIVERY) as unknown as EmailQueueLike,
  );
  const sendEmail = createSendEmail({
    store: emailStore,
    queue: deliveryQueue,
    renderer: templateRenderer,
    clock,
    logger,
    sender: {
      fromEmail: `${env.EMAIL_FROM_LOCAL_PART}@${env.EMAIL_DEFAULT_DOMAIN}`,
      fromName: env.EMAIL_FROM_NAME,
      domain: env.EMAIL_DEFAULT_DOMAIN,
    },
    // Phase 10 M2: the owner's wording, resolved at send time (event → global → built-in).
    customizer: createTemplateCustomizer({
      lookup: createNotificationTemplateRepository(prisma),
    }),
    // Phase 10 M8: open/click tracking behind EMAIL_TRACKING_ENABLED, then per owner and category.
    tracker:
      env.EMAIL_TRACKING_ENABLED && env.EMAIL_TRACKING_SECRET !== undefined
        ? createEmailTracker({
            policy: createTrackingPolicy(prisma),
            keys: { active: env.EMAIL_TRACKING_SECRET },
            apiUrl: env.API_PUBLIC_URL,
            webUrl: env.WEB_PUBLIC_URL,
            clock,
          })
        : undefined,
  });
  const reminderStore = createPrismaReminderStore(prisma);
  const reminderScheduler = createReminderScheduler({
    store: reminderStore,
    queue: createReminderQueue(queueFor(QueueName.REMINDERS) as unknown as RemindersQueueLike),
    clock,
    logger,
  });
  const sweepOutbox = createOutboxSweeper({
    store: emailStore,
    queue: deliveryQueue,
    lock: createSendLockProbe(redisProducer),
    clock,
    logger,
  });
  const calendarWriter = createCalendarWriter({
    provider: calendar.provider,
    tokens: calendar.tokens,
    destinations: createDestinationRepository(prisma),
    sink: createBookingWriteSink(bookingEffects, logger),
    pollMeet: (payload) => enqueueEnsureMeetLink(calendarWriteQueue, payload),
  });

  const holidaysRepository = createHolidaysYearlyRepository(prisma);

  // Phase 10 M4: browser push, on when the three VAPID settings are present.
  const vapid =
    env.VAPID_PUBLIC_KEY !== undefined &&
    env.VAPID_PRIVATE_KEY !== undefined &&
    env.VAPID_SUBJECT !== undefined
      ? {
          publicKey: env.VAPID_PUBLIC_KEY,
          privateKey: env.VAPID_PRIVATE_KEY,
          subject: env.VAPID_SUBJECT,
        }
      : null;
  const pushSender: PushSender =
    vapid === null
      ? { send: () => Promise.reject(new Error('Browser push is not configured (VAPID_* unset)')) }
      : createWebPushSender(vapid, clock);
  const notificationsQueue = queueFor(QueueName.NOTIFICATIONS) as unknown as NotificationsQueueLike;
  const pushSink = createPushSink({
    enabled: vapid !== null,
    channelsOf: async (userId) =>
      (
        await prisma.notificationPreference.findUnique({
          where: { userId },
          select: { channels: true },
        })
      )?.channels ?? null,
    enqueue: (payload) => enqueuePush(notificationsQueue, payload),
  });

  /** apps/mailer consumes the rest (MAILER_QUEUE_NAMES). */
  // The mailer's queues (MAILER_QUEUE_NAMES): delivery, and the Phase 10 M9 domain checks.
  type WorkerQueueName = Exclude<
    QueueName,
    typeof QueueName.EMAIL_DELIVERY | typeof QueueName.EMAIL_DOMAIN
  >;
  const processorMap: Record<WorkerQueueName, JobProcessor> = {
    [QueueName.EMAIL]: createEmailProcessor({
      sendEmail,
      bookingEmail: createBookingEmailHandler({
        repository: bookingEffects,
        sendEmail,
        cancelPending: (bookingId, templateKeys, at) =>
          emailStore.cancelPending(bookingId, templateKeys, at),
        cipher,
        clock,
        settings: {
          webUrl: env.WEB_PUBLIC_URL,
          apiUrl: env.API_PUBLIC_URL,
          organizerEmail: env.BOOKING_ORGANIZER_EMAIL,
          senderName: env.EMAIL_FROM_NAME,
        },
      }),
      sweepOutbox,
      adminEmail: createAdminEmailJobs({
        ...createAdminEmailRepository(prisma),
        sendEmail,
        logger,
      }),
    }),
    [QueueName.REMINDERS]: createRemindersProcessor({
      repository: bookingEffects,
      sendEmail,
      store: reminderStore,
      scheduler: reminderScheduler,
      clock,
      settings: {
        webUrl: env.WEB_PUBLIC_URL,
        senderName: env.EMAIL_FROM_NAME,
        unsubscribeSecret: env.EMAIL_UNSUBSCRIBE_SECRET,
      },
    }),
    [QueueName.CALENDAR_SYNC]: createCalendarSyncProcessor({
      repository: calendarSyncRepository,
      provider: calendar.provider,
      tokens: calendar.tokens,
      queue: calendarSyncQueue,
      redis: redisProducer,
      clock,
      importDays: env.BUSY_IMPORT_DAYS,
      maxEvents: env.BUSY_IMPORT_MAX_EVENTS,
      syncState: createSyncStateRepository(prisma, clock),
      push: {
        enabled: env.GOOGLE_PUSH_SYNC_ENABLED,
        webhookBaseUrl: env.GOOGLE_WEBHOOK_BASE_URL,
      },
      lock: createSyncLock(redisProducer),
      notify: createAttentionNotifier({
        load: (bookingId) => bookingEffects.load(bookingId),
        sendEmail,
        settings: { webUrl: env.WEB_PUBLIC_URL },
        logger,
      }),
    }),
    [QueueName.CALENDAR_WRITE]: createCalendarWriteProcessor(calendarWriter),
    [QueueName.NOTIFICATIONS]: createPushProcessor({
      repository: createPushRepository(prisma),
      sender: pushSender,
      clock,
    }),
    [QueueName.MAINTENANCE]: createMaintenanceProcessor(redisProducer, {
      approvals: createApprovalJobs({ repository: createApprovalsRepository(prisma), clock }),
      waitlist: createWaitlistJobs({
        repository: createWaitlistJobsRepository(prisma),
        sendEmail,
        cipher,
        invalidate: (ownerId) => invalidateAvailability(redisProducer, ownerId),
        scheduleExpiry: (entryId, expiresAt) =>
          scheduleWaitlistExpiry(waitlistQueue, entryId, expiresAt, clock.now()),
        clock,
        webUrl: env.WEB_PUBLIC_URL,
        logger,
      }),
      holidaysYearly: createHolidaysYearly({
        ...holidaysRepository,
        provider: createDateHolidaysProvider(),
        invalidate: (ownerId) => invalidateAvailability(redisProducer, ownerId),
        sendEmail,
        clock,
        webUrl: env.WEB_PUBLIC_URL,
        logger,
      }),
      emailStats: createEmailStats({
        repository: createEmailStatsRepository(
          prisma,
          env.MAILER_PUBLIC_IP === undefined ? [] : [env.MAILER_PUBLIC_IP],
        ),
        notify: createAlertNotifier({
          // Multi-user: the operator, not every account.
          owners: createOperatorsRepository(prisma, env.ADMIN_EMAILS).list,
          sendEmail,
          enqueuePush: (payload) => enqueuePush(notificationsQueue, payload),
          pushEnabled: vapid !== null,
          webUrl: env.WEB_PUBLIC_URL,
        }),
        clock,
        logger,
      }),
      emailRetention: createEmailRetention({
        repository: createEmailRetentionRepository(prisma),
        retentionDays: env.EMAIL_BODY_RETENTION_DAYS,
        clock,
        logger,
      }),
      polls: createPollLifecycle({
        repository: createPollLifecycleRepository(prisma),
        cipher,
        clock,
        webUrl: env.WEB_PUBLIC_URL,
        sendEmail: (payload, dedupeKey) => sendPollEmail(sendEmail, payload, dedupeKey),
        push: (ownerId, alert) =>
          vapid === null
            ? Promise.resolve()
            : enqueuePush(notificationsQueue, { userId: ownerId, kind: 'alert', alert }),
        invalidate: (ownerId) => invalidateAvailability(redisProducer, ownerId),
        scheduleJobs: (pollId, deadline) =>
          schedulePollJobs(
            queueFor(QueueName.MAINTENANCE) as unknown as PollJobsQueueLike,
            { pollId, deadline },
            clock.now(),
          ),
        logger,
      }),
      oneOffs: createRetireOneOffs({
        repository: createRetireOneOffsRepository(prisma),
        clock,
        logger,
      }),
      holds: createHoldJobs({
        repository: createHoldJobsRepository(prisma),
        invalidate: (ownerId) => invalidateAvailability(redisProducer, ownerId),
        clock,
        logger,
      }),
      digests: createDigestJobs({
        repository: createDigestRepository(prisma),
        sendEmail,
        schedulers: queueFor(QueueName.MAINTENANCE) as unknown as Queue,
        clock,
        webUrl: env.WEB_PUBLIC_URL,
        logger,
      }),
    }),
    [QueueName.DOMAIN_EVENTS]: createOutboxRelayProcessor({
      repository: bookingEffects,
      sinks: {
        upsertCalendar: (snapshot, options) =>
          enqueueCalendarUpsert(calendarWriteQueue, snapshot, options),
        cancelCalendar: (payload) => enqueueCalendarCancel(calendarWriteQueue, payload),
        email: (payload) => enqueueBookingEmail(queueFor(QueueName.EMAIL), payload),
        invalidate: (hostId, eventId) =>
          enqueueAvailabilityInvalidate(queueFor(QueueName.MAINTENANCE), hostId, eventId),
        push: pushSink,
        waitlist: (offer) => enqueueWaitlistOffer(waitlistQueue, offer, clock.now()),
        reminders: (effect) => {
          switch (effect.action) {
            case 'schedule':
              return reminderScheduler.schedule(effect.bookingId);
            case 'reschedule':
              return reminderScheduler.reschedule(effect.previousBookingId, effect.bookingId);
            case 'cancel':
              return reminderScheduler.cancel(effect.bookingId);
          }
        },
      },
    }),
  };

  const workers = new Map<QueueName, Worker>();
  for (const name of WORKER_QUEUE_NAMES) {
    const processor = processorMap[name as WorkerQueueName];
    const worker = createWorker(name, processor, {
      connection: redisWorker,
      logger,
      prisma,
      ...(QUEUE_OPTIONS[name] ?? { concurrency: env.WORKER_CONCURRENCY }),
    });
    workers.set(name, worker);
  }

  const connect = async (timeoutMs: number) => {
    await Promise.all([
      waitForRedis(redisWorker, timeoutMs),
      waitForRedis(redisProducer, timeoutMs),
      prisma.$connect(),
    ]);
  };

  const startSchedulers = async () => {
    const maintenanceQueue = queues.get(QueueName.MAINTENANCE);
    if (!maintenanceQueue) {
      throw new Error('Maintenance queue not initialized');
    }
    await registerSchedulers(maintenanceQueue, logger);
    await registerDigestReconcile(maintenanceQueue, logger);
    await registerEmailStatsRollup(maintenanceQueue, logger);
    await registerEmailRetention(maintenanceQueue, logger);
    await registerPollReconcile(maintenanceQueue, logger);
    await registerOutboxRelay(queueFor(QueueName.DOMAIN_EVENTS) as unknown as Queue, logger);
    await registerEmailSweeper(queueFor(QueueName.EMAIL) as unknown as Queue, logger);
    await registerReminderRecovery(queueFor(QueueName.REMINDERS) as unknown as Queue, logger);
    await registerPushCleanup(queueFor(QueueName.NOTIFICATIONS) as unknown as Queue, logger);
    await registerCalendarSchedulers(
      calendarSyncQueue as unknown as Queue,
      env.BUSY_REFRESH_INTERVAL_MIN,
      logger,
    );
  };

  const closeRedis = async (client: Redis) => {
    if (client.status === 'ready') {
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    } else {
      client.disconnect();
    }
  };

  return {
    env,
    logger,
    prisma,
    redisWorker,
    redisProducer,
    queues,
    workers,
    closers: [
      {
        name: 'workers',
        close: () => Promise.all(Array.from(workers.values()).map((w) => w.close())),
      },
      {
        name: 'queues',
        close: () => Promise.all(Array.from(queues.values()).map((q) => q.close())),
      },
      {
        name: 'redis',
        close: () => Promise.all([closeRedis(redisWorker), closeRedis(redisProducer)]),
      },
      {
        name: 'prisma',
        close: () => prisma.$disconnect(),
      },
    ],
    connect,
    startSchedulers,
  };
}
