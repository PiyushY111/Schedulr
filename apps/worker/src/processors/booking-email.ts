import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';

import type { SendEmail } from '@scheduler/email-engine';
import { bookingIcs, seriesIcs, seriesTimesOf } from '@scheduler/integrations';
import type { BookingEmailPayload } from '@scheduler/jobs';
import { resolveLocation } from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../lib/clock';
import {
  bookingEmailInput,
  STALE_ON_CANCEL,
  viewForAttendee,
  viewForHost,
} from '../mail/booking-email';
import type { WorkerContext } from '../worker-factory';

import type { BookingEffectsRepository, EffectsView } from './booking-effects/repository';
import { isPermanentEmailError } from './email';

/** How long a Meet booking's emails wait for Google to create the link. */
export const MEET_WAIT_MS = 60_000;

export interface BookingEmailDeps {
  repository: BookingEffectsRepository;
  sendEmail: SendEmail;
  /** Cancels a booking's pending stale mail (engine store). */
  cancelPending: (
    bookingId: string,
    templateKeys: readonly string[],
    at: number,
  ) => Promise<number>;
  cipher: Pick<TokenCipher, 'decrypt'>;
  clock: Clock;
  settings: { webUrl: string; apiUrl: string; organizerEmail: string; senderName: string };
}

/** Retried by BullMQ with backoff; not an error in the logs' sense. */
export class WaitingForMeetLinkError extends Error {
  override readonly name = 'WaitingForMeetLinkError';
}

function waitingForMeet(view: EffectsView, now: number): boolean {
  const meet = view.location.location?.kind === 'google_meet';
  return (
    meet &&
    view.hasDestination &&
    view.meetingUrl === null &&
    !view.calendarFailed &&
    now - view.createdAt < MEET_WAIT_MS
  );
}

function manageUrlOf(deps: BookingEmailDeps, payload: BookingEmailPayload): string | null {
  const invitee = payload.audience === 'invitee' || payload.audience === 'attendee';
  if (!invitee || payload.links?.manage === undefined) return null;
  const token = deps.cipher.decrypt(payload.links.manage, `booking:${payload.bookingId}:manage`);
  return `${deps.settings.webUrl}/manage/${token}`;
}

/** Phase 12 M2: the owner's approve / decline pages, from the tokens encrypted in the outbox. */
function decisionUrlsOf(deps: BookingEmailDeps, payload: BookingEmailPayload) {
  const approve = payload.links?.approve;
  const decline = payload.links?.decline;
  if (payload.kind !== 'approval-requested' || approve === undefined || decline === undefined)
    return null;
  const url = (token: string) => `${deps.settings.webUrl}/a/${token}`;
  return {
    approveUrl: url(deps.cipher.decrypt(approve, `booking:${payload.bookingId}:approve`)),
    declineUrl: url(deps.cipher.decrypt(decline, `booking:${payload.bookingId}:decline`)),
  };
}

/** Requests are not meetings yet: no calendar invite, nothing to wait for or make stale. */
const REQUEST_KINDS: ReadonlySet<string> = new Set([
  'request-received',
  'approval-requested',
  'request-declined',
]);

/** Phase 10 M3: the RESCHEDULE_REQUEST token, encrypted in the outbox like the manage link. */
function rescheduleTokenOf(deps: BookingEmailDeps, payload: BookingEmailPayload): string | null {
  const link = payload.links?.reschedule;
  if (payload.kind !== 'reschedule-requested' || link === undefined) return null;
  return deps.cipher.decrypt(link, `booking:${payload.bookingId}:reschedule`);
}

const LIVE: ReadonlySet<string> = new Set(['CONFIRMED', 'PENDING']);

/**
 * Phase 13 M5: a date of a series (or a detached one) invites to the whole series — one calendar
 * object with its EXDATEs and moved dates, cancelled only when the whole series is.
 */
function seriesCalendarFor(
  deps: Pick<BookingEmailDeps, 'clock' | 'settings'>,
  view: EffectsView,
  series: NonNullable<EffectsView['series']>,
  single: { locationText: string | null; invitee: { name: string; email: string } },
  guests: { name: string; email: string }[],
  manageUrl: string | null,
) {
  const ics = seriesIcs(
    {
      uid: view.uid,
      icsUid: series.icsUid,
      icsSequence: series.icsSequence,
      status: series.status,
      timeZone: series.timeZone,
      freq: series.freq,
      count: series.count,
      until: series.until,
      ...seriesTimesOf(
        series.dates.map((date) => ({
          ruleStart: date.ruleStart,
          ruleEnd: date.ruleEnd,
          holderStart: date.holderStart,
          holderEnd: date.holderEnd,
          live: LIVE.has(date.holderStatus),
          moved: date.moved,
        })),
      ),
      title: view.title,
      hostName: view.hostName,
      invitee: single.invitee,
      guests,
      locationText: single.locationText,
      meetingUrl: series.meetingUrl ?? view.meetingUrl,
    },
    {
      organizerEmail: deps.settings.organizerEmail,
      apiHost: new URL(deps.settings.apiUrl).hostname,
      webUrl: deps.settings.webUrl,
      manageUrl,
      now: deps.clock.now(),
    },
  );
  return {
    method: series.status === 'CANCELLED' ? ('CANCEL' as const) : ('REQUEST' as const),
    ics,
  };
}

/** The invite a booking email carries (Phase 13 M5: a series date's is the whole series). */
export function calendarFor(
  deps: Pick<BookingEmailDeps, 'clock' | 'settings'>,
  view: EffectsView,
  manageUrl: string | null,
) {
  const [invitee, ...others] = view.attendees;
  const where = resolveLocation(
    view.location.location,
    {
      inviteePhone: view.location.inviteePhone,
      hostName: view.hostName,
      meetingUrl: view.meetingUrl,
    },
    'invitee',
  );
  const guests = others.filter((a) => a.isGuest).map(({ name, email }) => ({ name, email }));
  const person = { name: invitee?.name ?? '', email: invitee?.email ?? '' };
  if (view.series !== null)
    return seriesCalendarFor(
      deps,
      view,
      view.series,
      { locationText: where.text, invitee: person },
      guests,
      manageUrl,
    );
  const ics = bookingIcs(
    {
      uid: view.uid,
      icsUid: view.icsUid,
      icsSequence: view.icsSequence,
      status: view.status,
      start: view.start,
      end: view.end,
      title: view.title,
      hostName: view.hostName,
      invitee: { name: invitee?.name ?? '', email: invitee?.email ?? '' },
      guests: others.filter((a) => a.isGuest).map(({ name, email }) => ({ name, email })),
      locationText: where.text,
      meetingUrl: view.meetingUrl,
    },
    {
      organizerEmail: deps.settings.organizerEmail,
      apiHost: new URL(deps.settings.apiUrl).hostname,
      webUrl: deps.settings.webUrl,
      manageUrl,
      now: deps.clock.now(),
    },
  );
  return { method: view.status === 'CANCELLED' ? ('CANCEL' as const) : ('REQUEST' as const), ics };
}

/**
 * Phase 12: an email about one group attendee shows the session as theirs (an owner email about
 * them keeps the session's own status: one seat leaving cancels nothing for the owner). A move
 * shows the session they left as the previous time.
 */
async function personalisedWith(
  repository: BookingEmailDeps['repository'],
  loaded: EffectsView,
  payload: BookingEmailPayload,
): Promise<EffectsView> {
  const session =
    payload.hostUserId === undefined ? loaded : viewForHost(loaded, payload.hostUserId);
  if (payload.attendeeId === undefined) return session;
  const view = viewForAttendee(session, payload.attendeeId, {
    ownStatus: payload.audience === 'attendee',
  });
  if (payload.previousBookingId === undefined) return view;
  const left = await repository.load(payload.previousBookingId);
  return left === null ? view : { ...view, previous: { start: left.start, end: left.end } };
}

/**
 * `email` / `booking-email`: one booking email, stored through the engine with its invite
 * (Phase 7 M6). The dedupe key (booking, kind, audience) makes it idempotent. Meet bookings wait
 * (by retrying) until the link exists, the write failed, or a minute passed; then the email says
 * the link will follow. A cancellation also cancels the booking's pending stale mail.
 */
export function createBookingEmailHandler(deps: BookingEmailDeps) {
  const personalised = (session: EffectsView, payload: BookingEmailPayload) =>
    personalisedWith(deps.repository, session, payload);
  return async (job: Job, context: WorkerContext) => {
    const payload = job.data as BookingEmailPayload;
    const session = await deps.repository.load(payload.bookingId);
    if (session === null) throw new UnrecoverableError('booking_missing');
    const view = await personalised(session, payload);
    const now = deps.clock.now();
    if (
      payload.kind !== 'cancelled' &&
      payload.kind !== 'reschedule-requested' &&
      !REQUEST_KINDS.has(payload.kind) &&
      waitingForMeet(view, now)
    ) {
      throw new WaitingForMeetLinkError('Meet link not ready');
    }
    const cancelling = payload.kind === 'cancelled' || payload.kind === 'reschedule-requested';
    // One group attendee leaving makes nobody else's mail stale; a cancelled session does.
    if (cancelling && (session.seatLimit === null || session.status === 'CANCELLED')) {
      // Phase 13 M5: "all future" makes every cancelled date's pending mail stale.
      for (const bookingId of new Set([view.id, ...(payload.seriesBookingIds ?? [])]))
        await deps.cancelPending(bookingId, STALE_ON_CANCEL, now);
    }

    const manageUrl = manageUrlOf(deps, payload);
    const history = { kind: payload.kind, audience: payload.audience, version: payload.version };
    try {
      const result = await deps.sendEmail(
        bookingEmailInput({
          payload,
          view,
          manageUrl,
          decisionUrls: decisionUrlsOf(deps, payload),
          rescheduleToken: rescheduleTokenOf(deps, payload),
          calendar: REQUEST_KINDS.has(payload.kind)
            ? undefined
            : calendarFor(deps, view, manageUrl),
          settings: { webUrl: deps.settings.webUrl, senderName: deps.settings.senderName },
        }),
      );
      if (!result.deduped)
        await deps.repository.addHistory(view.id, 'EMAIL_SENT', {
          ...history,
          messageId: result.messageId,
        });
      context.logger.info({ bookingId: view.id, ...history, ...result }, 'Booking email queued');
      return result;
    } catch (error) {
      if (!isPermanentEmailError(error)) throw error;
      await deps.repository.addHistory(view.id, 'EMAIL_FAILED', {
        ...history,
        error: (error as Error).message,
      });
      throw new UnrecoverableError((error as Error).message);
    }
  };
}
