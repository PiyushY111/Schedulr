/** Every BullMQ queue. Later phases add queues here (see the implementation plan's queue registry). */
export const QueueName = {
  EMAIL: 'email',
  REMINDERS: 'reminders',
  CALENDAR_SYNC: 'calendar-sync',
  CALENDAR_WRITE: 'calendar-write',
  MAINTENANCE: 'maintenance',
  /** Phase 6 outbox relay: DomainEvent rows → side-effect jobs. */
  DOMAIN_EVENTS: 'domain-events',
} as const;

export type QueueName = (typeof QueueName)[keyof typeof QueueName];

export const QUEUE_NAMES: readonly QueueName[] = Object.values(QueueName);
