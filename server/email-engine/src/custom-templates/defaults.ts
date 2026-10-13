import type { NotificationAudience, NotificationTrigger } from './whitelist';

export interface TemplateSourceText {
  subject: string;
  /** Markdown-lite. */
  body: string;
}

const WHEN_WHERE = [
  '- When: {{ booking.date }}, {{ booking.time }} ({{ booking.timezone }})',
  '- Where: {{ booking.location }}',
].join('\n');

const lines = (...paragraphs: string[]) => paragraphs.join('\n\n');

/**
 * The built-in wording of each customizable email as editable Markdown-lite: what the editor
 * starts from. Sending without an override still uses the React Email templates (which can show
 * or hide parts per booking); these sources are logic-free and close to that wording.
 */
const DEFAULTS: Partial<
  Record<`${NotificationTrigger}/${NotificationAudience}`, TemplateSourceText>
> = {
  'BOOKING_CONFIRMED/INVITEE': {
    subject: 'Confirmed: {{ event.title }} with {{ owner.name }}',
    body: lines(
      'Hi {{ invitee.first_name }},',
      'Your **{{ event.title }}** with {{ owner.name }} is confirmed.',
      WHEN_WHERE,
      'Need to change something? [Reschedule or cancel]({{ booking.manage_url }})',
    ),
  },
  'BOOKING_CONFIRMED/OWNER': {
    subject: 'New booking: {{ invitee.name }} — {{ event.title }}',
    body: lines(
      '{{ invitee.name }} ({{ invitee.email }}) booked **{{ event.title }}**.',
      WHEN_WHERE,
      '[View booking]({{ booking.manage_url }})',
    ),
  },
  'BOOKING_RESCHEDULED/INVITEE': {
    subject: 'Rescheduled: {{ event.title }} with {{ owner.name }}',
    body: lines(
      'Hi {{ invitee.first_name }},',
      'Your **{{ event.title }}** with {{ owner.name }} moved from {{ booking.previous_date }}, {{ booking.previous_time }} to:',
      WHEN_WHERE,
      '[Reschedule or cancel]({{ booking.manage_url }})',
    ),
  },
  'BOOKING_RESCHEDULED/OWNER': {
    subject: 'Rescheduled: {{ event.title }} with {{ invitee.name }}',
    body: lines(
      '**{{ event.title }}** with {{ invitee.name }} moved from {{ booking.previous_date }}, {{ booking.previous_time }} to:',
      WHEN_WHERE,
      '[View booking]({{ booking.manage_url }})',
    ),
  },
  'BOOKING_CANCELLED/INVITEE': {
    subject: 'Cancelled: {{ event.title }} with {{ owner.name }}',
    body: lines(
      'Hi {{ invitee.first_name }},',
      'Your **{{ event.title }}** with {{ owner.name }} on {{ booking.date }}, {{ booking.time }} was cancelled.',
      'Reason: {{ booking.cancel_reason }}',
      '[Book another time]({{ booking.rebook_url }})',
    ),
  },
  'BOOKING_CANCELLED/OWNER': {
    subject: 'Cancelled: {{ event.title }} with {{ invitee.name }}',
    body: lines(
      '**{{ event.title }}** with {{ invitee.name }} on {{ booking.date }}, {{ booking.time }} was cancelled.',
      'Reason: {{ booking.cancel_reason }}',
    ),
  },
  'REMINDER/INVITEE': {
    subject: 'Reminder: {{ event.title }} {{ booking.starts_in }}',
    body: lines(
      'Hi {{ invitee.first_name }},',
      'Your **{{ event.title }}** with {{ owner.name }} starts {{ booking.starts_in }}.',
      WHEN_WHERE,
    ),
  },
  'REMINDER/OWNER': {
    subject: 'Reminder: {{ event.title }} {{ booking.starts_in }}',
    body: lines(
      '**{{ event.title }}** with {{ invitee.name }} starts {{ booking.starts_in }}.',
      WHEN_WHERE,
      '[View booking]({{ booking.manage_url }})',
    ),
  },
  'FOLLOW_UP/INVITEE': {
    subject: 'How was {{ event.title }}?',
    body: lines(
      'Hi {{ invitee.first_name }},',
      'Thanks for meeting with {{ owner.name }}. How did it go?',
      '[Share quick feedback]({{ booking.feedback_url }})',
      'Want to meet again? [Book another time]({{ booking.rebook_url }})',
    ),
  },
  'RESCHEDULE_REQUESTED/INVITEE': {
    subject: '{{ owner.name }} asked to reschedule {{ event.title }}',
    body: lines(
      'Hi {{ invitee.first_name }},',
      '{{ owner.name }} can no longer make your **{{ event.title }}** on {{ booking.date }}, {{ booking.time }} and asked you to pick a new time.',
      '{{ owner.message }}',
      '[Pick a new time]({{ booking.reschedule_url }})',
    ),
  },
};

export function defaultTemplate(
  trigger: NotificationTrigger,
  audience: NotificationAudience,
): TemplateSourceText {
  const source = DEFAULTS[`${trigger}/${audience}`];
  if (source === undefined) throw new Error(`No default for ${trigger}/${audience}`);
  return source;
}
