import type { BookingEmailIssue } from '@scheduler/shared';

export const EMAIL_ISSUE_LABELS: Record<BookingEmailIssue, string> = {
  BOUNCED: 'Email bounced',
  COMPLAINED: 'Marked as spam',
  SUPPRESSED: 'Email blocked',
  FAILED: 'Email not delivered',
};

export const EMAIL_ISSUE_EXPLANATIONS: Record<BookingEmailIssue, string> = {
  BOUNCED: "The invitee's mail server refused our email; the address may be wrong.",
  COMPLAINED: 'The invitee reported one of our emails as spam; we stopped emailing them.',
  SUPPRESSED: "We didn't send it: this address bounced or unsubscribed before.",
  FAILED: 'We kept trying for a while and then gave up.',
};
