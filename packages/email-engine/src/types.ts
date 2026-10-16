import type { EmailCategory } from '@scheduler/email-templates';

/**
 * Engine vocabulary. Same values as the Prisma enums (packages/db), declared here so engine logic
 * depends on the EmailStore port only, never on the database (Phase 7 D2).
 */
export type { EmailCategory };

export const EMAIL_STATUSES = [
  'QUEUED',
  'SENDING',
  'DEFERRED',
  'SENT',
  'BOUNCED',
  'COMPLAINED',
  'FAILED',
  'SUPPRESSED',
  'CANCELLED',
] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export type EmailEventType =
  | 'QUEUED'
  | 'SUPPRESSED'
  | 'SENDING'
  | 'DEFERRED'
  | 'SENT'
  | 'BOUNCED_SYNC'
  | 'BOUNCED_ASYNC'
  | 'COMPLAINED'
  | 'FAILED'
  | 'CANCELLED'
  | 'UNSUBSCRIBED'
  | 'THROTTLED'
  | 'REQUEUED'
  /** Phase 10 M2: a custom template failed; the built-in default was sent. */
  | 'TEMPLATE_FALLBACK'
  /** Phase 10 M8 tracking. */
  | 'OPENED'
  | 'CLICKED'
  /** Phase 10 M6: the owner removed a suppression of this address (audit). */
  | 'SUPPRESSION_REMOVED';

export type SuppressionScope = 'ALL' | 'REMINDER';
export type SuppressionReason = 'HARD_BOUNCE' | 'COMPLAINT' | 'UNSUBSCRIBE' | 'MANUAL';

/** JSON-safe event detail: `{ smtpCode, enhancedStatus, response, mxHost, dsnAction, ... }`. */
export type EventDetail = Readonly<Record<string, string | number | boolean | null>>;
