import type {
  EmailCategoryValue,
  EmailStatusValue,
  SuppressionReasonValue,
} from '@scheduler/shared';

export const STATUS_LABELS: Record<EmailStatusValue, string> = {
  QUEUED: 'Queued',
  SENDING: 'Sending',
  DEFERRED: 'Retrying',
  SENT: 'Sent',
  BOUNCED: 'Bounced',
  COMPLAINED: 'Spam report',
  FAILED: 'Failed',
  SUPPRESSED: 'Not sent',
  CANCELLED: 'Cancelled',
};

/** Statuses that need the owner's attention (red chip). */
export const PROBLEM_STATUSES = new Set<EmailStatusValue>([
  'BOUNCED',
  'COMPLAINED',
  'FAILED',
  'SUPPRESSED',
]);

export const statusVariant = (status: EmailStatusValue) =>
  PROBLEM_STATUSES.has(status) ? 'destructive' : status === 'SENT' ? 'success' : 'outline';

export const CATEGORY_LABELS: Record<EmailCategoryValue, string> = {
  ACCOUNT: 'Account',
  TRANSACTIONAL: 'Booking',
  REMINDER: 'Reminder',
  DIGEST: 'Digest',
  TEST: 'Test',
  ALERT: 'Alert',
};

/** Every timeline event, in the owner's words. Tracking events are estimates (pixels, scanners). */
export const EVENT_LABELS: Record<string, string> = {
  QUEUED: 'Queued',
  TEMPLATE_FALLBACK: 'Default wording used',
  THROTTLED: 'Held back (sending limit)',
  SENDING: 'Sending',
  DEFERRED: 'Deferred (will retry)',
  REQUEUED: 'Queued again',
  SENT: 'Sent',
  BOUNCED_SYNC: 'Bounced',
  BOUNCED_ASYNC: 'Bounced (report received)',
  COMPLAINED: 'Marked as spam',
  FAILED: 'Failed',
  SUPPRESSED: 'Not sent (address suppressed)',
  CANCELLED: 'Cancelled',
  UNSUBSCRIBED: 'Unsubscribed',
  OPENED: 'Opened (approximate)',
  CLICKED: 'Link clicked (approximate)',
  SUPPRESSION_REMOVED: 'Suppression removed',
};

export const eventLabel = (type: string) => EVENT_LABELS[type] ?? 'Other event';

const TEMPLATE_LABELS: Record<string, string> = {
  'booking.confirmed.invitee': 'Confirmation',
  'booking.confirmed.owner': 'New-booking notice',
  'booking.rescheduled': 'Reschedule notice',
  'booking.cancelled': 'Cancellation notice',
  'booking.reminder': 'Reminder',
  'booking.follow-up': 'Follow-up',
  'booking.reschedule-requested': 'Reschedule request',
  'booking.needs-attention': 'Needs-attention notice',
  'digest.agenda': 'Daily agenda',
  'digest.weekly': 'Weekly summary',
  'account.verify-email': 'Verify email',
  'account.reset-password': 'Reset password',
  'account.email-change': 'Confirm new email',
  'account.password-changed': 'Password changed',
  'account.email-changed-notice': 'Email changed',
  'account.holidays-review': 'Holidays review',
  raw: 'Email',
};

export const templateLabel = (key: string) => TEMPLATE_LABELS[key] ?? key;

export const REASON_LABELS: Record<SuppressionReasonValue, string> = {
  HARD_BOUNCE: 'Hard bounce',
  COMPLAINT: 'Spam complaint',
  UNSUBSCRIBE: 'Unsubscribed',
  MANUAL: 'Added by you',
};
