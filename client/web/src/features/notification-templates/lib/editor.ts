import type { NotificationTrigger, TemplateIssueView, TemplateSlot } from '@scheduler/shared';

const TITLES: Record<NotificationTrigger, string> = {
  BOOKING_CONFIRMED: 'Booking confirmed',
  BOOKING_RESCHEDULED: 'Booking rescheduled',
  BOOKING_CANCELLED: 'Booking cancelled',
  REMINDER: 'Reminder',
  FOLLOW_UP: 'Follow-up after the meeting',
  RESCHEDULE_REQUESTED: 'Reschedule request',
};

export function slotLabel({ trigger, audience }: TemplateSlot) {
  return {
    title: TITLES[trigger],
    audience: audience === 'OWNER' ? 'To you' : 'To the invitee',
  };
}

export const TEMPLATES_PATH = '/app/settings/notifications';

export const templateEditorPath = ({ trigger, audience }: TemplateSlot, eventTypeId?: string) =>
  `${TEMPLATES_PATH}/templates/${trigger}/${audience}${
    eventTypeId === undefined ? '' : `?eventTypeId=${encodeURIComponent(eventTypeId)}`
  }`;

/** `{{ name }}` in place of the selection; the caret lands right after it. */
export function insertVariable(value: string, start: number, end: number, name: string) {
  const token = `{{ ${name} }}`;
  return { value: value.slice(0, start) + token + value.slice(end), caret: start + token.length };
}

/** The issues of one field as sentences with their position (subjects are one line). */
export const issuesFor = (issues: readonly TemplateIssueView[], field: 'subject' | 'body') =>
  issues
    .filter((issue) => issue.field === field)
    .map((issue) =>
      field === 'subject'
        ? `Column ${String(issue.column)}: ${issue.message}`
        : `Line ${String(issue.line)}, column ${String(issue.column)}: ${issue.message}`,
    );
