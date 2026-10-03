import { bookingDedupeKey } from '@scheduler/email-engine';
import type { DedupeAudience, SendEmailInput, TemplateKey } from '@scheduler/email-engine';
import type { BookingEmailPayload } from '@scheduler/jobs';
import { toIsoUtc } from '@scheduler/scheduling';
import { resolveLocation } from '@scheduler/shared';

import type { EffectsView } from '../processors/booking-effects/repository';

export interface BookingEmailSettings {
  webUrl: string;
  /** EMAIL_FROM_NAME: invitee mail is from "<host> via <this>". */
  senderName: string;
}

export interface BookingEmailContext {
  payload: BookingEmailPayload;
  view: EffectsView;
  manageUrl: string | null;
  calendar: { method: 'REQUEST' | 'CANCEL'; ics: string };
  settings: BookingEmailSettings;
}

/** Templates about a booking state that a cancellation makes stale (Phase 7 M6). */
export const STALE_ON_CANCEL = [
  'booking.confirmed.invitee',
  'booking.confirmed.owner',
  'booking.rescheduled',
  'booking.reminder',
] as const;

const isWebLink = (href: string | null) => href !== null && /^https?:\/\//.test(href);

/** The template, data and envelope for one booking email (all values resolved for the reader). */
export function bookingEmailInput({
  payload,
  view,
  manageUrl,
  calendar,
  settings,
}: BookingEmailContext): SendEmailInput<TemplateKey> {
  const forOwner = payload.audience === 'owner';
  const invitee = view.attendees.find((attendee) => !attendee.isGuest) ?? view.attendees[0];
  const where = resolveLocation(
    view.location.location,
    {
      inviteePhone: view.location.inviteePhone,
      hostName: view.hostName,
      meetingUrl: view.meetingUrl,
    },
    forOwner ? 'host' : 'invitee',
  );
  const meeting = {
    eventTitle: view.title,
    hostName: view.hostName,
    inviteeName: invitee?.name ?? 'Invitee',
    startUtc: toIsoUtc(view.start),
    endUtc: toIsoUtc(view.end),
    recipientTimeZone: forOwner ? view.hostTimeZone : view.inviteeTimeZone,
    timeFormat: forOwner ? view.hostTimeFormat : 'H24',
    location:
      where.kind === 'none'
        ? null
        : { text: where.text, url: isWebLink(where.href) ? where.href : null },
    linkPending: view.location.location?.kind === 'google_meet' && view.meetingUrl === null,
  } as const;
  const owner = {
    audience: 'owner',
    bookingUrl: `${settings.webUrl}/app/bookings?booking=${view.uid}`,
    inviteeEmail: invitee?.email ?? payload.to,
  } as const;
  const inviteeLinks = manageUrl === null ? {} : { manageUrl };
  const audienceKey: DedupeAudience =
    payload.audience === 'guest' ? `guest:${payload.to.toLowerCase()}` : payload.audience;
  const envelope = {
    to: { email: payload.to, ...(forOwner ? { name: view.hostName } : {}) },
    category: 'TRANSACTIONAL',
    bookingId: view.id,
    calendar,
    ...(forOwner
      ? { replyTo: invitee?.email }
      : { fromName: `${view.hostName} via ${settings.senderName}`, replyTo: view.hostEmail }),
  } as const;
  const previous = view.previous ?? { start: view.start, end: view.end };
  const cancel = {
    cancelledBy: view.cancelledBy ?? 'owner',
    ...(view.cancelReason === null ? {} : { cancelReason: view.cancelReason }),
  };

  switch (payload.kind) {
    case 'confirmation':
      return forOwner
        ? {
            ...envelope,
            template: 'booking.confirmed.owner',
            dedupeKey: bookingDedupeKey.confirmed(view.id, audienceKey),
            data: {
              ...meeting,
              bookingUrl: owner.bookingUrl,
              inviteeEmail: owner.inviteeEmail,
              answers: view.answers.map((answer) => ({
                label: answer.labelSnapshot,
                value: Array.isArray(answer.value) ? answer.value.join(', ') : String(answer.value),
              })),
            },
          }
        : {
            ...envelope,
            template: 'booking.confirmed.invitee',
            dedupeKey: bookingDedupeKey.confirmed(view.id, audienceKey),
            data: { ...meeting, ...inviteeLinks },
          };
    case 'rescheduled':
      return {
        ...envelope,
        template: 'booking.rescheduled',
        dedupeKey: bookingDedupeKey.rescheduled(view.id, view.icsSequence, audienceKey),
        data: {
          ...meeting,
          ...(forOwner ? owner : { audience: 'invitee', ...inviteeLinks }),
          previousStartUtc: toIsoUtc(previous.start),
          previousEndUtc: toIsoUtc(previous.end),
        },
      };
    case 'cancelled':
      return {
        ...envelope,
        template: 'booking.cancelled',
        dedupeKey: bookingDedupeKey.cancelled(view.id, audienceKey),
        data: forOwner
          ? { ...meeting, ...owner, ...cancel }
          : {
              ...meeting,
              audience: 'invitee',
              ...cancel,
              rebookUrl: `${settings.webUrl}/${view.hostUsername}/${view.eventSlug}`,
            },
      };
  }
}
