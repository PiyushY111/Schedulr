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
  /** Phase 12 M2: the owner's one-click links (approval-requested only). */
  decisionUrls?: { approveUrl: string; declineUrl: string } | null;
  /** Phase 10 M3: the decrypted RESCHEDULE_REQUEST token (reschedule-requested only). */
  rescheduleToken: string | null;
  /** Undefined: no invite (a request is not a meeting yet). */
  calendar: { method: 'REQUEST' | 'CANCEL'; ics: string } | undefined;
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

/**
 * Phase 12: a group session as one attendee's email shows it — only them and their answers, in
 * their zone; `ownStatus` reads a seat they gave up as a cancelled booking (their invite).
 */
export function viewForAttendee(
  view: EffectsView,
  attendeeId: string,
  { ownStatus }: { ownStatus: boolean },
): EffectsView {
  const active = view.attendees.find((attendee) => attendee.id === attendeeId);
  const waiting = view.pending.find((candidate) => candidate.id === attendeeId);
  const attendee =
    active ?? waiting ?? view.departed.find((candidate) => candidate.id === attendeeId);
  if (attendee === undefined) return view;
  const own = waiting === undefined ? 'CANCELLED' : 'PENDING';
  return {
    ...view,
    status: ownStatus && active === undefined ? own : view.status,
    inviteeTimeZone: attendee.timeZone ?? view.inviteeTimeZone,
    attendees: [attendee],
    departed: [],
    pending: [],
    approvalExpiresAt: attendee.approvalExpiresAt ?? view.approvalExpiresAt,
    answers: view.answers.filter((answer) => answer.attendeeId === attendeeId),
  };
}

/**
 * Phase 13 M2: the owner-side view as a collective booking's co-host reads it: their own name,
 * address, zone and time format in the host fields (the organizer's otherwise). Unknown host:
 * the view as it is.
 */
export function viewForHost(view: EffectsView, userId: string): EffectsView {
  const host = view.coHosts.find((candidate) => candidate.userId === userId);
  if (host === undefined) return view;
  return {
    ...view,
    hostName: host.name,
    hostEmail: host.email,
    hostTimeZone: host.timeZone,
    hostTimeFormat: host.timeFormat,
    ownerChannels: host.channels,
  };
}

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

/**
 * Phase 13 M5: the series dates an email is about (`seriesBookingIds`: a booked series, or the
 * dates "all future" took away), where each is now.
 */
export function seriesDataOf(view: EffectsView, payload: BookingEmailPayload) {
  const ids = new Set(payload.seriesBookingIds ?? []);
  if (ids.size === 0 || view.series === null) return {};
  const occurrences = view.series.dates
    .filter((date) => ids.has(date.holderId))
    .map((date) => ({ startUtc: toIsoUtc(date.holderStart), endUtc: toIsoUtc(date.holderEnd) }));
  return occurrences.length === 0 ? {} : { series: { frequency: view.series.freq, occurrences } };
}

/** Invitee mail is "<host> via <sender>" and replies go to the host; owner mail replies go to the invitee. */
export function senderOf(view: EffectsView, forOwner: boolean, senderName: string) {
  return forOwner
    ? { replyTo: inviteeOf(view)?.email }
    : { fromName: `${view.hostName} via ${senderName}`, replyTo: view.hostEmail };
}

/** Each recipient's emails dedupe apart; Phase 12 group emails are keyed by the attendee. */
function audienceKeyOf({
  audience,
  to,
  attendeeId,
  hostUserId,
  kind,
}: BookingEmailPayload): DedupeAudience {
  if (audience === 'guest') return `guest:${to.toLowerCase()}`;
  if (audience === 'attendee') return `attendee:${attendeeId ?? to.toLowerCase()}`;
  if (audience === 'owner' && attendeeId !== undefined) return `owner:${attendeeId}`;
  // Phase 13: a co-host's own copy; each host of a reassignment (old and new) by address.
  if (audience === 'owner' && hostUserId !== undefined) return `owner:h${hostUserId}`;
  if (audience === 'owner' && kind === 'reassigned') return `owner:${to.toLowerCase()}`;
  return audience;
}

/** The template, data and envelope for one booking email (all values resolved for the reader). */
export function bookingEmailInput({
  payload,
  view,
  manageUrl,
  decisionUrls = null,
  rescheduleToken,
  calendar,
  settings,
}: BookingEmailContext): SendEmailInput<TemplateKey> {
  const forOwner = payload.audience === 'owner';
  const invitee = inviteeOf(view);
  const meeting = { ...meetingOf(view, forOwner), ...seriesDataOf(view, payload) };
  const owner = {
    audience: 'owner',
    bookingUrl: `${settings.webUrl}/app/bookings?booking=${view.uid}`,
    inviteeEmail: invitee?.email ?? payload.to,
  } as const;
  const inviteeLinks = manageUrl === null ? {} : { manageUrl };
  const audienceKey = audienceKeyOf(payload);
  const envelope = {
    ...senderOf(view, forOwner, settings.senderName),
    to: { email: payload.to, ...(forOwner ? { name: view.hostName } : {}) },
    category: 'TRANSACTIONAL',
    bookingId: view.id,
    calendar,
  } as const;
  const previous = view.previous ?? { start: view.start, end: view.end };
  // Phase 12: a group session's sequence stays put while attendees come and go; its version moves.
  const sequence = payload.attendeeId === undefined ? view.icsSequence : view.version;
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
        dedupeKey: bookingDedupeKey.rescheduled(view.id, sequence, audienceKey),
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
    case 'request-received':
      return {
        ...envelope,
        calendar: undefined,
        template: 'booking.request-received',
        dedupeKey: bookingDedupeKey.requestReceived(view.id, audienceKey),
        data: {
          ...meeting,
          ...inviteeLinks,
          expiresAt: toIsoUtc(view.approvalExpiresAt ?? view.start),
        },
      };
    case 'approval-requested':
      return {
        ...envelope,
        calendar: undefined,
        template: 'booking.approval-requested',
        dedupeKey: bookingDedupeKey.approvalRequested(view.id, audienceKey),
        data: {
          ...meeting,
          inviteeEmail: owner.inviteeEmail,
          bookingUrl: owner.bookingUrl,
          approveUrl: decisionUrls?.approveUrl ?? owner.bookingUrl,
          declineUrl: decisionUrls?.declineUrl ?? owner.bookingUrl,
          expiresAt: toIsoUtc(view.approvalExpiresAt ?? view.start),
          answers: answersOf(view),
        },
      };
    case 'request-declined':
      return {
        ...envelope,
        calendar: undefined,
        template: 'booking.request-declined',
        dedupeKey: bookingDedupeKey.requestDeclined(view.id, audienceKey),
        data: {
          ...meeting,
          expired: payload.expired === true,
          ...(payload.message === undefined ? {} : { ownerMessage: payload.message }),
          rebookUrl: `${settings.webUrl}/${view.hostUsername}/${view.eventSlug}`,
        },
      };
    case 'reassigned':
      // The view's host is the new one: they get the confirmation; the old host, "moved to …".
      return payload.to.toLowerCase() === view.hostEmail.toLowerCase()
        ? {
            ...envelope,
            template: 'booking.confirmed.owner',
            dedupeKey: bookingDedupeKey.reassigned(view.id, sequence, audienceKey),
            data: {
              ...meeting,
              bookingUrl: owner.bookingUrl,
              inviteeEmail: owner.inviteeEmail,
              answers: answersOf(view),
            },
          }
        : {
            ...envelope,
            to: { email: payload.to },
            calendar: undefined,
            template: 'booking.host-changed',
            dedupeKey: bookingDedupeKey.reassigned(view.id, sequence, audienceKey),
            data: {
              ...meeting,
              ...owner,
              previousHostName: payload.previousHostName ?? payload.to,
            },
          };
    case 'details-updated':
      return {
        ...envelope,
        template: 'booking.rescheduled',
        dedupeKey: bookingDedupeKey.detailsUpdated(view.id, sequence, audienceKey),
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
