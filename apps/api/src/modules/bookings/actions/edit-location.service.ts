import { ErrorCode } from '@scheduler/shared';
import type { EditLocation } from '@scheduler/shared';

import { AppError, ConflictError, fieldError } from '../../../lib/errors';

import { notUpcoming, stillThere } from './context';
import type { BookingActionDeps } from './context';

export interface EditLocationDeps extends BookingActionDeps {
  /** A Google connection with a destination calendar exists (Meet links can be made). */
  meetReady: (ownerId: string) => Promise<boolean>;
}

const meetUnavailable = () =>
  new AppError(
    ErrorCode.GOOGLE_NOT_CONNECTED,
    409,
    'Connect Google Calendar (with a calendar for new events) to use Google Meet',
  );

/**
 * Phase 10 M3: a new place for an upcoming booking, same time. The Google event follows (new
 * version, `.ics` SEQUENCE + 1); the invitee and guests get a "details updated" email unless the
 * owner chose not to send one. A Meet link survives only while it stays a Meet.
 */
export function createEditLocation(deps: EditLocationDeps) {
  return async (hostId: string, uid: string, { location, notify }: EditLocation) => {
    const booking = await deps.owned(hostId, uid);
    const now = deps.clock.now();
    if (booking.status !== 'CONFIRMED' || booking.end <= now) throw notUpcoming();
    // Phase 13 M5: every date of a series shares one Google event (and its place).
    if (booking.seriesId !== null) {
      throw new ConflictError('The place of a series is the same for all its dates');
    }
    if (location.kind === 'ask_invitee') {
      throw fieldError(['location'], 'Choose where the meeting happens');
    }
    if (location.kind === 'phone_host_calls' && booking.location.inviteePhone === null) {
      throw fieldError(['location'], 'The invitee did not give a phone number to call');
    }
    if (location.kind === 'google_meet' && !(await deps.meetReady(hostId))) throw meetUnavailable();
    await deps.bookings.withHostLock(hostId, async (tx) => {
      const current = stillThere(await tx.lockBooking(booking.id));
      if (current.status !== 'CONFIRMED') throw notUpcoming();
      const wasMeet = current.location.location?.kind === 'google_meet';
      const keepsMeet = wasMeet && location.kind === 'google_meet';
      await tx.changeLocation(
        current.id,
        { location, inviteePhone: current.location.inviteePhone },
        keepsMeet ? current.meetingUrl : null,
      );
      await tx.addHistory(current.id, 'LOCATION_UPDATED', 'owner', {
        from: current.location.location?.kind ?? null,
        to: location.kind,
        notified: notify,
      });
      await tx.outbox('booking.location-updated', {
        bookingId: current.id,
        hostId,
        version: current.version + 1,
        notify,
      });
    });
    await deps.afterCommit?.();
  };
}
