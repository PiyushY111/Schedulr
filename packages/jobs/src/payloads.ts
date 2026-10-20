import { z } from 'zod';

import { bookingEmailSchema } from './booking-events';
import {
  calendarWriteSnapshotSchema,
  cancelEventSchema,
  ensureMeetLinkSchema,
  fullImportSchema,
  fullResyncSchema,
  incrementalSyncSchema,
  reconcileAllSchema,
  reconcileCalendarSchema,
  refreshAllSchema,
  renewChannelsSchema,
  safetyPollSchema,
  syncCalendarListSchema,
  watchStartSchema,
  watchStopSchema,
} from './calendar';
import { digestJobSchema } from './digests';
import { resendMessageSchema, testSendSchema } from './email-admin';
import type { QueueName } from './names';
import { pushSendSchema } from './notifications';
import { pollEmailSchema } from './polls';

const MAX_DEAD_LETTER_AGE_DAYS = 365;
const MAX_SESSION_RETENTION_DAYS = 365;
/** Decision D8: 1 MB of raw message is kept (larger DSNs are truncated by the listener). */
const MAX_INBOUND_RAW_CHARS = 1_048_576;

/** Auth emails the worker can render (apps/worker/src/mail/auth-templates.ts). */
export const AUTH_EMAIL_KINDS = [
  'verify-email',
  'reset-password',
  'email-change',
  'password-changed',
  'email-changed-notice',
  /** Phase 13 M0: an owner invites a co-host (7-day link to /auth/invite/<token>). */
  'co-host-invite',
  /** F01: two-factor sign-in turned on/off, a recovery code used, too many wrong codes. */
  'two-factor-notice',
] as const;

export type AuthEmailKind = (typeof AUTH_EMAIL_KINDS)[number];

const sendAuthEmailSchema = z.strictObject({
  kind: z.enum(AUTH_EMAIL_KINDS),
  to: z.email(),
  data: z.strictObject({
    name: z.string().min(1),
    link: z.url({ protocol: /^https?$/ }).optional(),
    newEmail: z.email().optional(),
    /** co-host-invite: the owner who sent it. */
    inviterName: z.string().min(1).max(80).optional(),
    /** two-factor-notice: what happened. */
    twoFactorEvent: z
      .enum(['enabled', 'disabled', 'recovery-code-used', 'too-many-attempts'])
      .optional(),
    /** two-factor-notice (recovery-code-used): unused codes left. */
    recoveryCodesLeft: z.int().min(0).max(10).optional(),
  }),
});

export type SendAuthEmailPayload = z.infer<typeof sendAuthEmailSchema>;

/** Payload schema for every job, per queue. Queues without jobs yet stay empty until their phase. */
export const jobPayloadSchemas = {
  email: {
    /** Holds a live token link: enqueue with removeOnComplete (apps/api/src/lib/auth-mail.ts). */
    'send-auth': sendAuthEmailSchema,
    /** A booking email (Phase 6 M5); links inside stay encrypted until the worker renders it. */
    'booking-email': bookingEmailSchema,
    /** Phase 7: re-enqueue orphaned QUEUED / DEFERRED / stuck SENDING messages (every minute). */
    'sweep-outbox': z.strictObject({}),
    /** Phase 10 M6: the message log's "Resend" (job id `resend_<messageId>_<n>`). */
    'resend-message': resendMessageSchema,
    /** Phase 10 M6: "Send test" with sample data (category TEST). */
    'test-send': testSendSchema,
    /** Phase 11 M4: poll invite, vote receipt (edit link inside), poll cancelled. */
    'poll-email': pollEmailSchema,
  },
  reminders: {
    /** Phase 7 M7: one reminder (job id `rem_<bookingId>_<audience>_<offsetMin>_<startUtcMs>`). */
    'send-reminder': z.strictObject({
      bookingId: z.uuid(),
      audience: z.enum(['invitee', 'owner']),
      offsetMin: z.int().min(1).max(10_080),
      startUtcMs: z.int().nonnegative(),
    }),
    /**
     * Phase 10 M3: the follow-up after the meeting (job id `fu_<bookingId>_<endUtcMs>`); the end
     * time makes a moved meeting's follow-up stale.
     */
    'send-follow-up': z.strictObject({ bookingId: z.uuid(), endUtcMs: z.int().nonnegative() }),
    /** Re-queue reminders Redis lost and schedule bookings that have none (every 15 min). */
    recover: z.strictObject({}),
  },
  'calendar-sync': {
    'sync-calendar-list': syncCalendarListSchema,
    'full-import': fullImportSchema,
    'refresh-all': refreshAllSchema,
    'watch-start': watchStartSchema,
    'watch-stop': watchStopSchema,
    incremental: incrementalSyncSchema,
    'full-resync': fullResyncSchema,
    /** Hourly: replace channels expiring within a day, open missing ones. */
    'renew-channels': renewChannelsSchema,
    /** Hourly: an incremental sync for calendars whose channel is healthy (decision D5). */
    'safety-poll': safetyPollSchema,
    /** Daily: one `reconcile-calendar` per conflict calendar. */
    reconcile: reconcileAllSchema,
    'reconcile-calendar': reconcileCalendarSchema,
  },
  'calendar-write': {
    'upsert-event': calendarWriteSnapshotSchema,
    'cancel-event': cancelEventSchema,
    'ensure-meet-link': ensureMeetLinkSchema,
  },
  maintenance: {
    heartbeat: z.strictObject({}),
    /** Backup of the API's own cache bump after a booking change (Phase 6 M5). */
    'availability-invalidate': z.strictObject({ hostId: z.uuid() }),
    /** Deletes outbox rows published more than `olderThanDays` ago. */
    'purge-domain-events': z.strictObject({ olderThanDays: z.int().min(1).max(365) }),
    'purge-dead-letters': z.strictObject({
      olderThanDays: z.int().min(1).max(MAX_DEAD_LETTER_AGE_DAYS),
    }),
    /** Deletes verification tokens used or expired more than `olderThanDays` ago. */
    'purge-verification-tokens': z.strictObject({
      olderThanDays: z.int().min(1).max(MAX_SESSION_RETENTION_DAYS),
    }),
    /** Deletes sessions that expired or were revoked more than `olderThanDays` ago. */
    'purge-expired-sessions': z.strictObject({
      olderThanDays: z.int().min(1).max(MAX_SESSION_RETENTION_DAYS),
    }),
    /** Phase 10 M5: one owner's daily agenda / weekly summary (scheduler `agenda:` / `weekly:`). */
    'digest-agenda': digestJobSchema,
    'digest-weekly': digestJobSchema,
    /** Startup + nightly: digest schedulers match the database again. */
    'digest-reconcile': z.strictObject({}),
    /** Phase 10 M7, every 15 min: today's and yesterday's stats, then the alert rules. */
    'email-stats-rollup': z.strictObject({}),
    /** Phase 10 M8, daily: drop HTML/text bodies past EMAIL_BODY_RETENTION_DAYS. */
    'email-body-retention': z.strictObject({}),
    /** Phase 11 M1: a durable hold ran out (job id `hold-expire_<holdId>`): bump the slots cache. */
    'hold-expire': z.strictObject({ holdId: z.uuid(), ownerId: z.uuid() }),
    /** Phase 11 M3, daily: retire the hidden events of one-offs that expired or were revoked unused. */
    'retire-one-offs': z.strictObject({}),
    /** Phase 11 M5: a poll's "voting closes tomorrow" reminder (job id `poll-reminder_<id>`). */
    'poll-reminder': z.strictObject({ pollId: z.uuid() }),
    /** Phase 11 M5: a poll's deadline: close it (job id `poll-close_<id>`). */
    'poll-close': z.strictObject({ pollId: z.uuid() }),
    /** Phase 11 M5, every 15 min and on boot: open polls get their jobs back (Redis loss). */
    'poll-reconcile': z.strictObject({}),
    /**
     * Phase 12 M2: a request's expiry (job id `approval-expire_<bookingId|attendeeId>`); a no-op
     * once the owner decided.
     */
    'approval-expire': z.strictObject({ bookingId: z.uuid(), attendeeId: z.uuid().optional() }),
    /** Phase 12 M2, every 10 min: expire overdue requests whose job was lost (Redis flush). */
    'approval-sweep': z.strictObject({}),
    /**
     * Phase 13 M6: a time of the event freed up (or the owner pressed "offer now" for `entryId`):
     * offer it to the first one waiting. Job id `waitlist-offer_<eventTypeId>_<start>` coalesces.
     */
    'waitlist-offer': z.strictObject({
      eventTypeId: z.uuid(),
      slotStartUtc: z.int().nonnegative(),
      entryId: z.uuid().optional(),
    }),
    /** Phase 13 M6: an offer's claim window ended (job id `waitlist-expire_<entryId>`). */
    'waitlist-expire': z.strictObject({ entryId: z.uuid() }),
    /** Phase 13 M6, every 5 min: expire overdue offers whose job was lost (Redis flush). */
    'waitlist-sweep': z.strictObject({}),
    /**
     * Phase 13 M6: "you are on the waitlist". `leave` is the leave token, encrypted with the
     * token cipher (AAD `waitlist:{entryId}:leave`): only its hash is stored.
     */
    'waitlist-joined': z.strictObject({ entryId: z.uuid(), leave: z.string().min(1) }),
    /** Phase 11 M1, daily: delete holds released or expired more than `olderThanDays` ago. */
    'purge-slot-holds': z.strictObject({ olderThanDays: z.int().min(1).max(365) }),
  },
  'domain-events': {
    relay: z.strictObject({}),
  },
  notifications: {
    /** Phase 10 M4: one browser push to all of a user's devices. */
    'push-send': pushSendSchema,
    /** Daily: drop subscriptions past `expiresAt` or with 5 failures. */
    'push-cleanup': z.strictObject({}),
  },
  'email-delivery': {
    /** Deliver one stored EmailMessage (job id `deliver_<messageId>`). */
    deliver: z.strictObject({ messageId: z.uuid() }),
    /** Phase 7 M5: a DSN/ARF received by the bounce listener, parsed by the mailer. */
    inbound: z.strictObject({
      raw: z.string().min(1).max(MAX_INBOUND_RAW_CHARS),
      /** The RCPT TO the listener accepted (VERP or the feedback-loop address). */
      rcpt: z.email(),
      remoteIp: z.union([z.ipv4(), z.ipv6()]),
      heloName: z.string().max(255).optional(),
      receivedAt: z.iso.datetime(),
    }),
  },
  'email-domain': {
    /**
     * Phase 10 M9: DNS checks + DKIM rotation progress for one domain (on demand) or all
     * (daily scheduler).
     */
    'domain-check': z.strictObject({ domainId: z.uuid().optional() }),
    /** Phase 10 M9, daily: DNS blocklists for the sending IP and every domain. */
    'blocklist-check': z.strictObject({}),
  },
} as const satisfies Record<QueueName, Record<string, z.ZodType>>;

type Schemas = typeof jobPayloadSchemas;

export type JobName<Q extends QueueName> = keyof Schemas[Q] & string;

export type JobPayload<Q extends QueueName, J extends JobName<Q>> = Schemas[Q][J] extends z.ZodType
  ? z.infer<Schemas[Q][J]>
  : never;

/** Thrown for payloads that can never succeed; the worker turns it into a BullMQ UnrecoverableError. */
export class JobPayloadError extends Error {
  override readonly name = 'JobPayloadError';

  constructor(
    readonly queue: QueueName,
    readonly jobName: string,
    detail: string,
  ) {
    super(`Invalid payload for ${queue}/${jobName}: ${detail}`);
  }
}

export function parseJobPayload<Q extends QueueName, J extends JobName<Q>>(
  queue: Q,
  jobName: J,
  data: unknown,
): JobPayload<Q, J> {
  const schemas: Readonly<Record<string, z.ZodType | undefined>> = jobPayloadSchemas[queue];
  const schema = schemas[jobName];
  if (schema === undefined) {
    throw new JobPayloadError(queue, jobName, `Unknown job ${queue}/${jobName}`);
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new JobPayloadError(queue, jobName, z.prettifyError(result.error));
  }
  return result.data as JobPayload<Q, J>;
}
