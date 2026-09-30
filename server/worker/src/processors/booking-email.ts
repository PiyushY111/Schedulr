import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';

import { MailerError } from '@scheduler/email-engine';
import type { MailerPort } from '@scheduler/email-engine';
import { bookingIcs } from '@scheduler/integrations';
import type { BookingEmailPayload } from '@scheduler/jobs';
import { resolveLocation } from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../lib/clock';
import { renderBookingEmail } from '../mail/booking-templates';
import type { WorkerContext } from '../worker-factory';

import type { BookingEffectsRepository, EffectsView } from './booking-effects/repository';

/** How long a Meet booking's emails wait for Google to create the link. */
export const MEET_WAIT_MS = 60_000;
const SENT_MARKER_TTL_SEC = 7 * 24 * 60 * 60;

export interface BookingEmailDeps {
  repository: BookingEffectsRepository;
  mailer: MailerPort;
  cipher: Pick<TokenCipher, 'decrypt'>;
  /** Sent markers (until Phase 7's EmailMessage.dedupeKey). */
  redis: Pick<Redis, 'get' | 'set'>;
  clock: Clock;
  settings: { webUrl: string; apiUrl: string; organizerEmail: string };
}

/** Retried by BullMQ with backoff; not an error in the logs' sense. */
export class WaitingForMeetLinkError extends Error {
  override readonly name = 'WaitingForMeetLinkError';
}

const sentKey = (jobId: string) => `sent:${jobId}`;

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

function attachmentFor(deps: BookingEmailDeps, view: EffectsView, manageUrl: string | null) {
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
  const content = bookingIcs(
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
  const method = view.status === 'CANCELLED' ? ('CANCEL' as const) : ('REQUEST' as const);
  return {
    filename: 'meeting.ics',
    contentType: `text/calendar; method=${method}; charset=UTF-8`,
    content,
    method,
  };
}

/**
 * `email` / `booking-email`: one booking email, with the .ics attached. Idempotent (a sent marker
 * per job id). Meet bookings wait (by retrying) until the link exists, the write failed, or a
 * minute passed; then the email says the link will follow.
 */
export function createBookingEmailHandler(deps: BookingEmailDeps) {
  return async (job: Job, context: WorkerContext) => {
    const payload = job.data as BookingEmailPayload;
    const jobId = job.id ?? `${payload.bookingId}:${payload.kind}:${payload.to}`;
    if ((await deps.redis.get(sentKey(jobId))) !== null) return { status: 'already_sent' };
    const view = await deps.repository.load(payload.bookingId);
    if (view === null) throw new UnrecoverableError('booking_missing');
    const now = deps.clock.now();
    if (payload.kind !== 'cancelled' && waitingForMeet(view, now))
      throw new WaitingForMeetLinkError('Meet link not ready');

    const reader = payload.audience === 'owner' ? 'host' : 'invitee';
    const where = resolveLocation(
      view.location.location,
      {
        inviteePhone: view.location.inviteePhone,
        hostName: view.hostName,
        meetingUrl: view.meetingUrl,
      },
      reader,
    );
    const manageUrl = manageUrlOf(deps, payload);
    const [invitee] = view.attendees;
    const rendered = renderBookingEmail({
      kind: payload.kind,
      audience: payload.audience,
      title: view.title,
      hostName: view.hostName,
      inviteeName: invitee?.name ?? 'Invitee',
      start: view.start,
      end: view.end,
      timeZone: payload.audience === 'owner' ? view.hostTimeZone : view.inviteeTimeZone,
      location: { text: where.text, href: where.href },
      linkPending: view.location.location?.kind === 'google_meet' && view.meetingUrl === null,
      manageUrl,
      cancelReason: view.cancelReason,
      answers: view.answers.map((a) => ({ label: a.labelSnapshot, value: String(a.value) })),
    });
    try {
      const { messageId } = await deps.mailer.send({
        ...rendered,
        to: payload.to,
        category: 'booking',
        dedupeKey: jobId,
        attachments: [attachmentFor(deps, view, manageUrl)],
      });
      await deps.redis.set(sentKey(jobId), messageId, 'EX', SENT_MARKER_TTL_SEC);
      await deps.repository.addHistory(view.id, 'EMAIL_SENT', {
        kind: payload.kind,
        audience: payload.audience,
        version: payload.version,
      });
      context.logger.info(
        { bookingId: view.id, kind: payload.kind, audience: payload.audience, messageId },
        'Booking email sent',
      );
      return { messageId };
    } catch (error) {
      if (error instanceof MailerError && error.permanent) {
        await deps.repository.addHistory(view.id, 'EMAIL_FAILED', {
          kind: payload.kind,
          audience: payload.audience,
          error: error.message,
        });
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }
  };
}
