import {
  describeDuration,
  formatMeetingParts,
  parseTemplateData,
} from '@scheduler/email-templates';
import type {
  BookingCancelledData,
  BookingConfirmedInviteeData,
  BookingConfirmedOwnerData,
  BookingFollowUpData,
  BookingRescheduleRequestedData,
  BookingReminderData,
  BookingRescheduledData,
  MeetingData,
  TemplateData,
  TemplateKey,
} from '@scheduler/email-templates';
import type { TemplateSlot } from '@scheduler/shared';
import { fromIsoUtc } from '@scheduler/scheduling/time';

import type { TemplateVars } from '../custom-templates/render';
import { sampleVars } from '../custom-templates/sample-vars';
import { answerKey } from '../custom-templates/whitelist';
import type { NotificationTrigger } from '../custom-templates/whitelist';

/** A built-in booking email, seen as a customizable slot plus its variable values. */
export interface CustomizableEmail {
  slot: TemplateSlot;
  vars: TemplateVars;
  /** Reminders: kept in the footer (and List-Unsubscribe) whatever the wording. */
  unsubscribeUrl: string | undefined;
}

/** The meeting fields variables are built from; the zone is re-parsed when formatting. */
type Meeting = Pick<
  MeetingData,
  'inviteeName' | 'hostName' | 'eventTitle' | 'startUtc' | 'endUtc' | 'location'
> &
  Partial<Pick<MeetingData, 'timeFormat' | 'locale'>> & { recipientTimeZone: string };
type Audience = 'invitee' | 'owner';

const MINUTE_MS = 60_000;

/** Only the options that are set (`exactOptionalPropertyTypes`). */
const timeOptions = ({
  timeFormat,
  locale,
}: Partial<Pick<MeetingData, 'timeFormat' | 'locale'>>) => ({
  ...(timeFormat === undefined ? {} : { timeFormat }),
  ...(locale === undefined ? {} : { locale }),
});

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** The variables every booking email has, formatted for the recipient. */
function meetingVars(data: Meeting, inviteeEmail: string | null) {
  const { date, time, zoneName } = formatMeetingParts(
    data.startUtc,
    data.endUtc,
    data.recipientTimeZone,
    timeOptions(data),
  );
  const minutes = Math.round((fromIsoUtc(data.endUtc) - fromIsoUtc(data.startUtc)) / MINUTE_MS);
  return {
    'invitee.name': data.inviteeName,
    'invitee.first_name': firstName(data.inviteeName),
    ...(inviteeEmail === null ? {} : { 'invitee.email': inviteeEmail }),
    'owner.name': data.hostName,
    'event.title': data.eventTitle,
    'event.duration': describeDuration(minutes),
    'booking.date': date,
    'booking.time': time,
    'booking.timezone': zoneName,
    'booking.location': data.location?.text ?? '',
    'booking.meeting_url': data.location?.url ?? '',
  };
}

function previousVars(data: Meeting & { previousStartUtc: string; previousEndUtc: string }) {
  const { date, time } = formatMeetingParts(
    data.previousStartUtc,
    data.previousEndUtc,
    data.recipientTimeZone,
    timeOptions(data),
  );
  return { 'booking.previous_date': date, 'booking.previous_time': time };
}

const answerVars = (answers: readonly { label: string; value: string }[]) =>
  Object.fromEntries(
    answers.map(({ label, value }) => [`booking.answers.${answerKey(label)}`, value]),
  );

/** Owner mail links to the booking in the dashboard; invitee mail to the manage page (if any). */
const manageUrlOf = (data: {
  audience: Audience;
  bookingUrl?: string | undefined;
  manageUrl?: string | undefined;
}) => (data.audience === 'owner' ? data.bookingUrl : data.manageUrl);

const slotOf = (trigger: TemplateSlot['trigger'], audience: Audience): TemplateSlot => ({
  trigger,
  audience: audience === 'owner' ? 'OWNER' : 'INVITEE',
});

const withoutUndefined = (vars: Record<string, string | undefined>): TemplateVars =>
  Object.fromEntries(Object.entries(vars).filter(([, value]) => value !== undefined));

/**
 * The slot and variables of a booking email, from the same validated data the built-in template
 * renders (so both versions say the same things). Null for mail that cannot be customized
 * (account mail, Phase 9 needs-attention, raw).
 */
export function customizableEmail<K extends TemplateKey>(
  template: K,
  input: TemplateData<K>,
  to: string,
): CustomizableEmail | null {
  switch (template) {
    case 'booking.confirmed.invitee': {
      const data = parseTemplateData(template, input) as BookingConfirmedInviteeData;
      return {
        slot: slotOf('BOOKING_CONFIRMED', 'invitee'),
        unsubscribeUrl: undefined,
        vars: withoutUndefined({
          ...meetingVars(data, to),
          'booking.manage_url': data.manageUrl,
          ...answerVars(data.answers),
        }),
      };
    }
    case 'booking.confirmed.owner': {
      const data = parseTemplateData(template, input) as BookingConfirmedOwnerData;
      return {
        slot: slotOf('BOOKING_CONFIRMED', 'owner'),
        unsubscribeUrl: undefined,
        vars: {
          ...meetingVars(data, data.inviteeEmail),
          'booking.manage_url': data.bookingUrl,
          ...answerVars(data.answers),
        },
      };
    }
    case 'booking.rescheduled': {
      const data = parseTemplateData(template, input) as BookingRescheduledData;
      return {
        slot: slotOf('BOOKING_RESCHEDULED', data.audience),
        unsubscribeUrl: undefined,
        vars: withoutUndefined({
          ...meetingVars(data, data.audience === 'owner' ? data.inviteeEmail : to),
          ...previousVars(data),
          'booking.manage_url': manageUrlOf(data),
        }),
      };
    }
    case 'booking.cancelled': {
      const data = parseTemplateData(template, input) as BookingCancelledData;
      return {
        slot: slotOf('BOOKING_CANCELLED', data.audience),
        unsubscribeUrl: undefined,
        vars: withoutUndefined({
          ...meetingVars(data, data.audience === 'owner' ? data.inviteeEmail : to),
          'booking.manage_url': manageUrlOf(data),
          'booking.cancel_reason': data.cancelReason ?? '',
          'booking.rebook_url': data.audience === 'invitee' ? data.rebookUrl : undefined,
        }),
      };
    }
    case 'booking.reminder': {
      const data = parseTemplateData(template, input) as BookingReminderData;
      return {
        slot: slotOf('REMINDER', data.audience),
        unsubscribeUrl: data.unsubscribeUrl,
        vars: withoutUndefined({
          ...meetingVars(data, data.audience === 'owner' ? data.inviteeEmail : to),
          'booking.manage_url': manageUrlOf(data),
          'booking.starts_in': data.relative,
        }),
      };
    }
    case 'booking.follow-up': {
      const data = parseTemplateData(template, input) as BookingFollowUpData;
      return {
        slot: slotOf('FOLLOW_UP', 'invitee'),
        unsubscribeUrl: data.unsubscribeUrl,
        vars: withoutUndefined({
          ...meetingVars(data, to),
          'booking.feedback_url': data.feedbackUrl,
          'booking.rebook_url': data.rebookUrl,
        }),
      };
    }
    case 'booking.reschedule-requested': {
      const data = parseTemplateData(template, input) as BookingRescheduleRequestedData;
      return {
        slot: slotOf('RESCHEDULE_REQUESTED', 'invitee'),
        unsubscribeUrl: undefined,
        vars: {
          ...meetingVars(data, to),
          'booking.reschedule_url': data.rescheduleUrl,
          'owner.message': data.ownerMessage ?? '',
        },
      };
    }
    default:
      return null;
  }
}

/** A stored booking as the editor's preview reads it (Phase 10 M2 "preview with a booking"). */
export interface PreviewFacts extends Meeting {
  inviteeEmail: string;
  /** Owner: the dashboard link; invitee: a stand-in (manage tokens are only stored hashed). */
  manageUrl: string;
  rebookUrl: string;
  cancelReason: string | null;
  previous: { startUtc: string; endUtc: string } | null;
  answers: readonly { label: string; value: string }[];
}

/**
 * Preview values from a real booking; the sample values stay for what only exists when the
 * email is sent (reminder lead time, feedback and reschedule links, the owner's note).
 */
export function bookingPreviewVars(
  trigger: NotificationTrigger,
  facts: PreviewFacts,
): TemplateVars {
  return {
    ...sampleVars(trigger),
    ...meetingVars(facts, facts.inviteeEmail),
    ...(facts.previous === null
      ? {}
      : previousVars({
          ...facts,
          previousStartUtc: facts.previous.startUtc,
          previousEndUtc: facts.previous.endUtc,
        })),
    'booking.manage_url': facts.manageUrl,
    'booking.rebook_url': facts.rebookUrl,
    'booking.cancel_reason': facts.cancelReason ?? '',
    ...answerVars(facts.answers),
  };
}
