/** Every BullMQ queue. Later phases add queues here (see the implementation plan's queue registry). */
export const QueueName = {
  EMAIL: 'email',
  REMINDERS: 'reminders',
  CALENDAR_SYNC: 'calendar-sync',
  CALENDAR_WRITE: 'calendar-write',
  MAINTENANCE: 'maintenance',
  /** Phase 6 outbox relay: DomainEvent rows → side-effect jobs. */
  DOMAIN_EVENTS: 'domain-events',
  /**
   * Phase 7: SMTP delivery and inbound bounces, consumed only by server/mailer. Separate from
   * `email` (worker jobs): BullMQ cannot split one queue between two consumers by job name.
   */
  EMAIL_DELIVERY: 'email-delivery',
  /** Phase 10 M4: browser push (Web Push) to the owner's devices. */
  NOTIFICATIONS: 'notifications',
  /**
   * Phase 10 M9: DNS checks, blocklists and DKIM rotation, consumed by server/mailer (it holds the
   * signer for the DKIM self-test and the DNS resolvers).
   */
  EMAIL_DOMAIN: 'email-domain',
} as const;

export type QueueName = (typeof QueueName)[keyof typeof QueueName];

export const QUEUE_NAMES: readonly QueueName[] = Object.values(QueueName);

/** Queues server/mailer consumes; server/worker consumes every other queue. */
export const MAILER_QUEUE_NAMES: readonly QueueName[] = [
  QueueName.EMAIL_DELIVERY,
  QueueName.EMAIL_DOMAIN,
];
export const WORKER_QUEUE_NAMES: readonly QueueName[] = QUEUE_NAMES.filter(
  (name) => !MAILER_QUEUE_NAMES.includes(name),
);
