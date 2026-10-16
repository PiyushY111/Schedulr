import { NOTIFICATION_AUDIENCES, NOTIFICATION_TRIGGERS } from '@scheduler/shared';
import type { NotificationAudience, NotificationTrigger } from '@scheduler/shared';

/** Same values as the Prisma enums; the engine does not depend on the database. */
export { NOTIFICATION_AUDIENCES, NOTIFICATION_TRIGGERS };
export type { NotificationAudience, NotificationTrigger };

/**
 * What a variable holds, which decides where it may appear: only `url` variables may be a link
 * target. Dates and times arrive pre-formatted for the recipient; the renderer never formats.
 */
export type VariableKind = 'text' | 'url' | 'datetime' | 'email';

export interface VariableSpec {
  name: string;
  kind: VariableKind;
  description: string;
}

const v = (name: string, kind: VariableKind, description: string): VariableSpec => ({
  name,
  kind,
  description,
});

const COMMON: readonly VariableSpec[] = [
  v('invitee.name', 'text', 'The invitee’s full name'),
  v('invitee.first_name', 'text', 'The invitee’s first name'),
  v('owner.name', 'text', 'Your name'),
  v('event.title', 'text', 'The event type’s title'),
  v('event.duration', 'text', 'The meeting length, e.g. “30 minutes”'),
  v('booking.date', 'datetime', 'The meeting date in the recipient’s time zone'),
  v('booking.time', 'datetime', 'The start and end time in the recipient’s time zone'),
  v('booking.timezone', 'text', 'The recipient’s time zone'),
  v('booking.location', 'text', 'Where the meeting happens'),
  v('booking.meeting_url', 'url', 'The video call link (empty without one)'),
  v(
    'booking.manage_url',
    'url',
    'Invitee emails: their reschedule / cancel page. Your emails: the booking in your dashboard',
  ),
];

/** `booking.answers.<questionKey>`: listed once as a pattern, resolved by {@link lookupVariable}. */
const ANSWERS_PREFIX = 'booking.answers.';
const ANSWERS = v(`${ANSWERS_PREFIX}*`, 'text', 'The answer to a booking question');

export const TRIGGER_VARIABLES = {
  BOOKING_CONFIRMED: [...COMMON, ANSWERS, v('invitee.email', 'email', 'The invitee’s email')],
  BOOKING_RESCHEDULED: [
    ...COMMON,
    v('booking.previous_date', 'datetime', 'The old meeting date'),
    v('booking.previous_time', 'datetime', 'The old start and end time'),
  ],
  BOOKING_CANCELLED: [
    ...COMMON,
    v('booking.cancel_reason', 'text', 'The reason given when cancelling (may be empty)'),
    v('booking.rebook_url', 'url', 'Your booking page for this event'),
  ],
  REMINDER: [
    ...COMMON,
    v('booking.starts_in', 'text', 'How soon the meeting starts, e.g. “in 1 hour”'),
  ],
  FOLLOW_UP: [
    ...COMMON,
    v('booking.feedback_url', 'url', 'The feedback page for this meeting'),
    v('booking.rebook_url', 'url', 'Your booking page for this event'),
  ],
  RESCHEDULE_REQUESTED: [
    ...COMMON,
    v('booking.reschedule_url', 'url', 'The link to pick a new time'),
    v('owner.message', 'text', 'Your note to the invitee (may be empty)'),
  ],
} as const satisfies Record<NotificationTrigger, readonly VariableSpec[]>;

const KEY_PATTERN = /^[a-z0-9_]+$/;

/** A question's key in `booking.answers.<key>`: its label, lowercased, non-alphanumerics → `_`. */
export const answerKey = (label: string): string =>
  label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

export const variablesFor = (trigger: NotificationTrigger): readonly VariableSpec[] =>
  TRIGGER_VARIABLES[trigger];

/** The variable's spec when `name` is allowed for `trigger`, else null. */
export function lookupVariable(trigger: NotificationTrigger, name: string): VariableSpec | null {
  const specs = variablesFor(trigger);
  if (name.startsWith(ANSWERS_PREFIX)) {
    const key = name.slice(ANSWERS_PREFIX.length);
    const allowed = specs.some((spec) => spec.name === ANSWERS.name);
    return allowed && KEY_PATTERN.test(key) ? { ...ANSWERS, name } : null;
  }
  return specs.find((spec) => spec.name === name && spec !== ANSWERS) ?? null;
}

/** The answer key of a `booking.answers.<key>` variable, else null. */
export const answerKeyOf = (name: string): string | null =>
  name.startsWith(ANSWERS_PREFIX) ? name.slice(ANSWERS_PREFIX.length) : null;
