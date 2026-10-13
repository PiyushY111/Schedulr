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
  /** Phase 10 M3: the decrypted RESCHEDULE_REQUEST token (reschedule-requested only). */
  rescheduleToken: string | null;
  calendar: { method: 'REQUEST' | 'CANCEL'; ics: string };
  settings: BookingEmailSettings;
}

/** Templates about a booking state that a cancellation makes stale (Phase 7 M6). */
export const STALE_ON_CANCEL = [
  'booking.confirmed.invitee',
  'booking.confirmed.owner',
  'booking.rescheduled',
  'booking.reminder',
  'booking.follow-up',
] as const;

const isWebLink = (href: string | null) => href !== null && /^https?:\/\//.test(href);

export const inviteeOf = (view: EffectsView) =>
  view.attendees.find((attendee) => !attendee.isGuest) ?? view.attendees[0];

/** The fields every booking email shares, resolved for the reader (owner or invitee side). */
export function meetingOf(view: EffectsView, forOwner: boolean) {
  const where = resolveLocation(
    view.location.location,
    {
      inviteePhone: view.location.inviteePhone,
      hostName: view.hostName,
      meetingUrl: view.meetingUrl,
    },
    forOwner ? 'host' : 'invitee',
  );
  return {
    eventTitle: view.title,
    hostName: view.hostName,
    inviteeName: inviteeOf(view)?.name ?? 'Invitee',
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
}

/** The invitee's answers as email text (owner confirmations; Phase 10 custom templates). */
export const answersOf = (view: EffectsView) =>
  view.answers.map((answer) => ({
    label: answer.labelSnapshot,
    value: Array.isArray(answer.value) ? answer.value.join(', ') : String(answer.value),
  }));

/** Invitee mail is "<host> via <sender>" and replies go to the host; owner mail replies go to the invitee. */
export function senderOf(view: EffectsView, forOwner: boolean, senderName: string) {
  return forOwner
    ? { replyTo: inviteeOf(view)?.email }
    : { fromName: `${view.hostName} via ${senderName}`, replyTo: view.hostEmail };
}

/** The template, data and envelope for one booking email (all values resolved for the reader). */
export function bookingEmailInput({
  payload,
  view,
  manageUrl,
  rescheduleToken,
  calendar,
  settings,
}: BookingEmailContext): SendEmailInput<TemplateKey> {
  const forOwner = payload.audience === 'owner';
  const invitee = inviteeOf(view);
  const meeting = meetingOf(view, forOwner);
  const owner = {
    audience: 'owner',
    bookingUrl: `${settings.webUrl}/app/bookings?booking=${view.uid}`,
    inviteeEmail: invitee?.email ?? payload.to,
  } as const;
  const inviteeLinks = manageUrl === null ? {} : { manageUrl };
  const audienceKey: DedupeAudience =
    payload.audience === 'guest' ? `guest:${payload.to.toLowerCase()}` : payload.audience;
  const envelope = {
    ...senderOf(view, forOwner, settings.senderName),
    to: { email: payload.to, ...(forOwner ? { name: view.hostName } : {}) },
    category: 'TRANSACTIONAL',
    bookingId: view.id,
    calendar,
  } as const;
  const previous = view.previous ?? { start: view.start, end: view.end };
  const cancel = {
    cancelledBy: view.cancelledBy ?? 'owner',
    ...(view.cancelReason === null ? {} : { cancelReason: view.cancelReason }),
  };

  // Phase 10 M3: each owner "Resend confirmation" is its own email.
  const confirmedKey =
    payload.resend === undefined
      ? bookingDedupeKey.confirmed(view.id, audienceKey)
      : bookingDedupeKey.resend(view.id, audienceKey, payload.resend);

  switch (payload.kind) {
    case 'confirmation':
      return forOwner
        ? {
            ...envelope,
            template: 'booking.confirmed.owner',
            dedupeKey: confirmedKey,
            data: {
              ...meeting,
              bookingUrl: owner.bookingUrl,
              inviteeEmail: owner.inviteeEmail,
              answers: answersOf(view),
            },
          }
        : {
            ...envelope,
            template: 'booking.confirmed.invitee',
            dedupeKey: confirmedKey,
            // Answers feed `booking.answers.*` in custom wording; the built-in email omits them.
            data: { ...meeting, ...inviteeLinks, answers: answersOf(view) },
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
    case 'reschedule-requested':
      return {
        ...envelope,
        template: 'booking.reschedule-requested',
        dedupeKey: bookingDedupeKey.rescheduleRequested(view.id, audienceKey),
        data: {
          ...meeting,
          rescheduleUrl: `${settings.webUrl}/${view.hostUsername}/${view.eventSlug}?rescheduleRequest=${encodeURIComponent(rescheduleToken ?? '')}`,
          ...(payload.message === undefined ? {} : { ownerMessage: payload.message }),
        },
      };
    case 'details-updated':
      return {
        ...envelope,
        template: 'booking.rescheduled',
        dedupeKey: bookingDedupeKey.detailsUpdated(view.id, view.icsSequence, audienceKey),
        data: {
          ...meeting,
          ...(forOwner ? owner : { audience: 'invitee', ...inviteeLinks }),
          previousStartUtc: toIsoUtc(view.start),
          previousEndUtc: toIsoUtc(view.end),
          locationOnly: true,
        },
      };
  }
}
