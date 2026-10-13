import { bookingEventPayloadSchemas, isBookingEventType } from '@scheduler/jobs';
import type {
  BookingEmailKind,
  BookingEmailPayload,
  BookingEventType,
  CalendarWriteSnapshot,
  CancelEventPayload,
} from '@scheduler/jobs';
import { resolveLocation } from '@scheduler/shared';

import type { EffectsView, OutboxRow } from './repository';

/** Where fan-out jobs go (queues in production, recorders in tests). Job ids dedupe re-sends. */
export interface EffectSinks {
  /** `restoreRequestedAt`: an owner-requested re-write of the same version (Phase 9 M3). */
  upsertCalendar(
    snapshot: CalendarWriteSnapshot,
    options?: { restoreRequestedAt: number },
  ): Promise<unknown>;
  cancelCalendar(payload: CancelEventPayload): Promise<unknown>;
  email(payload: BookingEmailPayload): Promise<unknown>;
  invalidate(hostId: string, eventId: string): Promise<unknown>;
  /** Phase 7 M7: schedule, move or remove the booking's reminders. */
  reminders(effect: ReminderEffect): Promise<unknown>;
  /** Phase 10 M4: a browser push to the owner (the sink checks their preferences). */
  push?(payload: {
    userId: string;
    kind: 'created' | 'rescheduled' | 'cancelled';
    bookingId: string;
  }): Promise<unknown>;
}

export type ReminderEffect =
  | { action: 'schedule'; bookingId: string }
  | { action: 'reschedule'; previousBookingId: string; bookingId: string }
  | { action: 'cancel'; bookingId: string };

/** The events that change the booking itself (emails, reminders); restores only touch Google. */
type BookingChangeType = Extract<
  BookingEventType,
  'booking.created' | 'booking.rescheduled' | 'booking.cancelled'
>;

function reminderEffectOf(
  type: BookingChangeType,
  bookingId: string,
  previousBookingId: string | undefined,
): ReminderEffect {
  if (type === 'booking.cancelled') return { action: 'cancel', bookingId };
  if (type === 'booking.rescheduled' && previousBookingId !== undefined) {
    return { action: 'reschedule', previousBookingId, bookingId };
  }
  return { action: 'schedule', bookingId };
}

const EMAIL_KIND: Record<BookingChangeType, BookingEmailKind> = {
  'booking.created': 'confirmation',
  'booking.rescheduled': 'rescheduled',
  'booking.cancelled': 'cancelled',
};

/** The owner's notification kind (`NotificationPreference.channels`) for each change. */
const PUSH_KIND: Record<BookingChangeType, 'created' | 'rescheduled' | 'cancelled'> = {
  'booking.created': 'created',
  'booking.rescheduled': 'rescheduled',
  'booking.cancelled': 'cancelled',
};

/** Unknown or malformed outbox rows can never succeed: the relay records them and moves on. */
export class UnknownDomainEventError extends Error {
  override readonly name = 'UnknownDomainEventError';
}

/** The Google event for a booking version (same event for the whole reschedule chain). */
export function calendarSnapshotOf(view: EffectsView, version: number): CalendarWriteSnapshot {
  const [invitee, ...others] = view.attendees;
  const answers = view.answers.map((answer) => `${answer.labelSnapshot}: ${String(answer.value)}`);
  const where = resolveLocation(
    view.location.location,
    { inviteePhone: view.location.inviteePhone, hostName: view.hostName },
    'host',
  );
  return {
    bookingId: view.rootBookingId,
    version,
    userId: view.hostId,
    event: {
      summary: `${view.title} with ${invitee?.name ?? 'invitee'}`.slice(0, 1024),
      description: [
        'Booked with Scheduler.',
        invitee ? `Invitee: ${invitee.name} <${invitee.email}>` : '',
        ...answers,
      ]
        .filter((line) => line !== '')
        .join('\n')
        .slice(0, 8192),
      start: view.start,
      end: view.end,
      timeZone: view.hostTimeZone,
      attendees: [invitee, ...others]
        .filter((attendee) => attendee !== undefined)
        .map(({ name, email }) => ({ email, displayName: name.slice(0, 200) })),
      location: view.location.location?.kind === 'google_meet' ? null : where.text.slice(0, 1024),
      conference: view.location.location?.kind === 'google_meet' ? 'google_meet' : null,
    },
  };
}

/**
 * Phase 10 M3: the same time, a new place. The Google event follows (a new version); the invitee
 * and guests hear about it only when the owner chose to tell them.
 */
async function fanOutLocationUpdate(
  view: EffectsView,
  version: number,
  notify: boolean,
  sinks: EffectSinks,
): Promise<void> {
  if (view.hasDestination) await sinks.upsertCalendar(calendarSnapshotOf(view, version));
  if (!notify) return;
  const base = { bookingId: view.id, version, kind: 'details-updated' as const };
  const [invitee, ...rest] = view.attendees;
  if (invitee !== undefined) await sinks.email({ ...base, audience: 'invitee', to: invitee.email });
  for (const guest of rest.filter((attendee) => attendee.isGuest)) {
    await sinks.email({ ...base, audience: 'guest', to: guest.email });
  }
}

/**
 * One outbox event → its side-effect jobs: the calendar write (when the owner has a destination
 * calendar), emails to the invitee, the owner and each guest, and a backup cache bump.
 */
export async function fanOut(row: OutboxRow, view: EffectsView, sinks: EffectSinks): Promise<void> {
  if (!isBookingEventType(row.type))
    throw new UnknownDomainEventError(`Unknown domain event ${row.type}`);
  const parsed = bookingEventPayloadSchemas[row.type].safeParse(row.payload);
  if (!parsed.success) throw new UnknownDomainEventError(`Malformed ${row.type} payload`);
  const { version } = parsed.data;
  if (row.type === 'booking.calendar-restore') {
    // Phase 9 M3 "keep": the Google event was moved or deleted outside the app; put it back.
    if (view.hasDestination && 'requestedAt' in parsed.data) {
      await sinks.upsertCalendar(calendarSnapshotOf(view, version), {
        restoreRequestedAt: parsed.data.requestedAt,
      });
    }
    return;
  }
  if (row.type === 'booking.no-show') return; // Phase 14 workflows consume it; nothing to send.
  if (row.type === 'booking.location-updated') {
    await fanOutLocationUpdate(view, version, 'notify' in parsed.data && parsed.data.notify, sinks);
    return;
  }
  const links = 'links' in parsed.data ? parsed.data.links : undefined;
  const rescheduleRequest =
    'rescheduleRequest' in parsed.data ? parsed.data.rescheduleRequest : undefined;

  if (view.hasDestination) {
    if (row.type === 'booking.cancelled') {
      await sinks.cancelCalendar({ bookingId: view.rootBookingId, version, userId: view.hostId });
    } else {
      await sinks.upsertCalendar(calendarSnapshotOf(view, version));
    }
  }

  const kind = EMAIL_KIND[row.type];
  const base = { bookingId: view.id, version, kind };
  const [invitee, ...rest] = view.attendees;
  if (invitee !== undefined && rescheduleRequest !== undefined) {
    // Phase 10 M3 (D2): the invitee is asked to pick a new time instead of just told it is off.
    await sinks.email({
      ...base,
      kind: 'reschedule-requested',
      audience: 'invitee',
      to: invitee.email,
      links: { reschedule: rescheduleRequest.link },
      ...(rescheduleRequest.message === undefined ? {} : { message: rescheduleRequest.message }),
    });
  } else if (invitee !== undefined) {
    await sinks.email({
      ...base,
      audience: 'invitee',
      to: invitee.email,
      ...(links === undefined ? {} : { links }),
    });
  }
  // Phase 10 M5: the owner chose per kind whether these reach their inbox.
  if (view.ownerChannels[PUSH_KIND[row.type]].email) {
    await sinks.email({ ...base, audience: 'owner', to: view.hostEmail });
  }
  for (const guest of rest.filter((attendee) => attendee.isGuest)) {
    await sinks.email({ ...base, audience: 'guest', to: guest.email });
  }
  const previousBookingId =
    'previousBookingId' in parsed.data && typeof parsed.data.previousBookingId === 'string'
      ? parsed.data.previousBookingId
      : undefined;
  await sinks.reminders(reminderEffectOf(row.type, view.id, previousBookingId));
  await sinks.push?.({ userId: view.hostId, kind: PUSH_KIND[row.type], bookingId: view.id });
  await sinks.invalidate(view.hostId, row.id);
}
