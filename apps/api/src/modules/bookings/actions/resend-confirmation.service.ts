import type { BookingEmailPayload } from '@scheduler/jobs';
import type { ResendConfirmation } from '@scheduler/shared';

import { ConflictError } from '../../../lib/errors';
import { encryptLinks, newTokens } from '../booking.service';

import { stillThere } from './context';
import type { BookingActionDeps } from './context';

export interface ResendConfirmationDeps extends BookingActionDeps {
  /** Queues the `booking-email` job (the worker renders and stores it). */
  enqueueEmail: (payload: BookingEmailPayload) => Promise<unknown>;
  /** 3 per booking per hour (Phase 8 limiter); throws 429 over the limit. */
  limit: (bookingId: string) => Promise<void>;
  hostEmail: (hostId: string) => Promise<string>;
}

/**
 * Phase 10 M3: "Resend confirmation". Each resend is the n-th one (its own job and dedupe key
 * `resend:<bookingId>:<audience>:<n>`). The invitee's copy carries fresh manage and `.ics` links:
 * the stored ones exist only as hashes. Recorded in the history.
 */
export function createResendConfirmation(deps: ResendConfirmationDeps) {
  return async (hostId: string, uid: string, audience: ResendConfirmation['audience']) => {
    const booking = await deps.owned(hostId, uid);
    if (booking.status !== 'CONFIRMED') {
      throw new ConflictError('Only confirmed bookings have a confirmation to resend');
    }
    // Phase 12: a group session has no one invitee; each attendee keeps their own links.
    if (booking.seatLimit !== null && audience === 'invitee') {
      throw new ConflictError('A group session has no single invitee to resend to');
    }
    await deps.limit(booking.id);
    const invitee = booking.attendees.find((attendee) => !attendee.isGuest);
    const to = audience === 'owner' ? await deps.hostEmail(hostId) : invitee?.email;
    if (to === undefined) throw new ConflictError('This booking has no invitee to email');

    const payload = await deps.bookings.withHostLock(hostId, async (tx) => {
      const current = stillThere(await tx.lockBooking(booking.id));
      const n = (await tx.countHistory(current.id, 'EMAIL_RESENT', audience)) + 1;
      let links: BookingEmailPayload['links'];
      if (audience === 'invitee') {
        const tokens = newTokens(current.end);
        for (const row of tokens.rows) await tx.addToken(current.id, row);
        links = encryptLinks(deps.cipher, current.id, tokens.raw);
      }
      await tx.addHistory(current.id, 'EMAIL_RESENT', 'owner', { audience, n });
      return {
        bookingId: current.id,
        version: current.version,
        kind: 'confirmation',
        audience,
        to,
        resend: n,
        ...(links === undefined ? {} : { links }),
      } satisfies BookingEmailPayload;
    });
    await deps.enqueueEmail(payload);
  };
}
