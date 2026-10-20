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

/** Phase 10 M8: why an open or click was flagged approximate (server `approximateReason`). */
const APPROXIMATE_REASONS: Record<string, string> = {
  gmail_image_proxy: 'Gmail image proxy',
  apple_privacy_proxy: 'Apple Mail Privacy Protection',
  yahoo_proxy: 'Yahoo image proxy',
  security_scanner: 'Security scanner',
  no_user_agent: 'An automated fetch',
  prefetch_on_delivery: 'Security scanner (right after sending)',
};

export const approximateReasonLabel = (reason: string) =>
  APPROXIMATE_REASONS[reason] ?? 'An automated fetch';

const TEMPLATE_LABELS: Record<string, string> = {
  'booking.confirmed.invitee': 'Confirmation',
  'booking.confirmed.owner': 'New-booking notice',
  'booking.rescheduled': 'Reschedule notice',
  'booking.cancelled': 'Cancellation notice',
  'booking.host-changed': 'Host changed',
  'booking.reminder': 'Reminder',
  'booking.follow-up': 'Follow-up',
  'booking.reschedule-requested': 'Reschedule request',
  'booking.needs-attention': 'Needs-attention notice',
  'booking.request-received': 'Request received',
  'booking.approval-requested': 'Approval request',
  'booking.request-declined': 'Request declined',
  'digest.agenda': 'Daily agenda',
  'digest.weekly': 'Weekly summary',
  'account.verify-email': 'Verify email',
  'account.reset-password': 'Reset password',
  'account.email-change': 'Confirm new email',
  'account.password-changed': 'Password changed',
  'account.email-changed-notice': 'Email changed',
  'account.two-factor-notice': 'Two-factor sign-in',
  'account.co-host-invite': 'Co-host invite',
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
