import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';

import type { SendEmail } from '@scheduler/email-engine';
import { bookingIcs } from '@scheduler/integrations';
import type { BookingEmailPayload } from '@scheduler/jobs';
import { resolveLocation } from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../lib/clock';
import { bookingEmailInput, STALE_ON_CANCEL } from '../mail/booking-email';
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
  if (payload.audience !== 'invitee' || payload.links?.manage === undefined) return null;
  const token = deps.cipher.decrypt(payload.links.manage, `booking:${payload.bookingId}:manage`);
  return `${deps.settings.webUrl}/manage/${token}`;
}

/** Phase 10 M3: the RESCHEDULE_REQUEST token, encrypted in the outbox like the manage link. */
function rescheduleTokenOf(deps: BookingEmailDeps, payload: BookingEmailPayload): string | null {
  const link = payload.links?.reschedule;
  if (payload.kind !== 'reschedule-requested' || link === undefined) return null;
  return deps.cipher.decrypt(link, `booking:${payload.bookingId}:reschedule`);
}

function calendarFor(deps: BookingEmailDeps, view: EffectsView, manageUrl: string | null) {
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
 * `email` / `booking-email`: one booking email, stored through the engine with its invite
 * (Phase 7 M6). The dedupe key (booking, kind, audience) makes it idempotent. Meet bookings wait
 * (by retrying) until the link exists, the write failed, or a minute passed; then the email says
 * the link will follow. A cancellation also cancels the booking's pending stale mail.
 */
export function createBookingEmailHandler(deps: BookingEmailDeps) {
  return async (job: Job, context: WorkerContext) => {
    const payload = job.data as BookingEmailPayload;
    const view = await deps.repository.load(payload.bookingId);
    if (view === null) throw new UnrecoverableError('booking_missing');
    const now = deps.clock.now();
    if (
      payload.kind !== 'cancelled' &&
      payload.kind !== 'reschedule-requested' &&
      waitingForMeet(view, now)
    ) {
      throw new WaitingForMeetLinkError('Meet link not ready');
    }
    const cancelling = payload.kind === 'cancelled' || payload.kind === 'reschedule-requested';
    if (cancelling) await deps.cancelPending(view.id, STALE_ON_CANCEL, now);

    const manageUrl = manageUrlOf(deps, payload);
    const history = { kind: payload.kind, audience: payload.audience, version: payload.version };
    try {
      const result = await deps.sendEmail(
        bookingEmailInput({
          payload,
          view,
          manageUrl,
          rescheduleToken: rescheduleTokenOf(deps, payload),
          calendar: calendarFor(deps, view, manageUrl),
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
