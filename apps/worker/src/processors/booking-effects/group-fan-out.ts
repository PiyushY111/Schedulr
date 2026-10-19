import { bookingEventPayloadSchemas } from '@scheduler/jobs';
import type { BookingEmailKind, BookingEventPayload, EncryptedLinks } from '@scheduler/jobs';

import { calendarSnapshotOf } from './calendar-snapshot';
import type { EffectSinks } from './effect-sinks';
import type { EffectsView } from './repository';

/** Phase 12 events about one attendee of a group session. */
export const ATTENDEE_EVENTS = [
  'booking.attendee-added',
  'booking.attendee-cancelled',
  'booking.attendee-moved',
] as const;
export type AttendeeEventType = (typeof ATTENDEE_EVENTS)[number];

export const isAttendeeEvent = (type: string): type is AttendeeEventType =>
  (ATTENDEE_EVENTS as readonly string[]).includes(type);

/** Loads another booking's view (the session an attendee left). */
export type LoadView = (bookingId: string) => Promise<EffectsView | null>;

type PushKind = 'created' | 'rescheduled' | 'cancelled';

/** The calendar follows the session: written while seats are taken, deleted with the last one. */
async function syncCalendar(
  view: EffectsView,
  version: number,
  cancelled: boolean,
  sinks: EffectSinks,
) {
  if (!view.hasDestination) return;
  if (cancelled) {
    await sinks.cancelCalendar({ bookingId: view.rootBookingId, version, userId: view.hostId });
  } else {
    await sinks.upsertCalendar(calendarSnapshotOf(view, version));
  }
}

/** One email to the attendee about their own seat, and (if they want it) one to the owner. */
async function tellAttendeeAndOwner(
  view: EffectsView,
  change: {
    version: number;
    kind: BookingEmailKind;
    push: PushKind;
    attendeeId: string;
    links?: EncryptedLinks | undefined;
    previousBookingId?: string;
  },
  sinks: EffectSinks,
) {
  const attendee = [...view.attendees, ...view.pending, ...view.departed].find(
    (a) => a.id === change.attendeeId,
  );
  const base = {
    bookingId: view.id,
    version: change.version,
    kind: change.kind,
    attendeeId: change.attendeeId,
    ...(change.previousBookingId === undefined
      ? {}
      : { previousBookingId: change.previousBookingId }),
  };
  if (attendee !== undefined) {
    await sinks.email({
      ...base,
      audience: 'attendee',
      to: attendee.email,
      ...(change.links === undefined ? {} : { links: change.links }),
    });
  }
  if (view.ownerChannels[change.push].email) {
    await sinks.email({ ...base, audience: 'owner', to: view.hostEmail });
  }
  await sinks.push?.({ userId: view.hostId, kind: change.push, bookingId: view.id });
}

async function attendeeAdded(
  view: EffectsView,
  payload: BookingEventPayload<'booking.attendee-added'>,
  sinks: EffectSinks,
) {
  await syncCalendar(view, payload.version, false, sinks);
  await tellAttendeeAndOwner(
    view,
    {
      version: payload.version,
      kind: 'confirmation',
      push: 'created',
      attendeeId: payload.attendeeId,
      links: payload.links,
    },
    sinks,
  );
  // M2: the first approved attendee confirms a waiting session (idempotent otherwise).
  await sinks.reminders({ action: 'schedule', bookingId: view.id });
}

async function attendeeCancelled(
  view: EffectsView,
  payload: BookingEventPayload<'booking.attendee-cancelled'>,
  sinks: EffectSinks,
) {
  await syncCalendar(view, payload.version, payload.sessionCancelled, sinks);
  await tellAttendeeAndOwner(
    view,
    {
      version: payload.version,
      kind: 'cancelled',
      push: 'cancelled',
      attendeeId: payload.attendeeId,
    },
    sinks,
  );
  if (payload.sessionCancelled) await sinks.reminders({ action: 'cancel', bookingId: view.id });
}

async function attendeeMoved(
  view: EffectsView,
  payload: BookingEventPayload<'booking.attendee-moved'>,
  sinks: EffectSinks,
  load: LoadView,
) {
  await syncCalendar(view, payload.version, false, sinks);
  const previous = await load(payload.previousBookingId);
  if (previous !== null) {
    await syncCalendar(previous, payload.previousVersion, payload.previousSessionCancelled, sinks);
  }
  await tellAttendeeAndOwner(
    view,
    {
      version: payload.version,
      kind: 'rescheduled',
      push: 'rescheduled',
      attendeeId: payload.attendeeId,
      links: payload.links,
      previousBookingId: payload.previousBookingId,
    },
    sinks,
  );
  if (payload.previousSessionCancelled) {
    await sinks.reminders({ action: 'cancel', bookingId: payload.previousBookingId });
  }
  // Idempotent (deterministic reminder ids): a session that already had reminders keeps them.
  await sinks.reminders({ action: 'schedule', bookingId: view.id });
}

/**
 * Phase 12: the side effects of one attendee joining, leaving or moving. Each email shows only
 * that attendee; the session's calendar event follows its seats (D2: the last seat deletes it).
 */
export async function fanOutAttendeeEvent(
  row: { id: string; type: AttendeeEventType; payload: unknown },
  view: EffectsView,
  sinks: EffectSinks,
  load: LoadView,
): Promise<boolean> {
  const handled = await handle(row, view, sinks, load);
  if (handled) await sinks.invalidate(view.hostId, row.id);
  return handled;
}

/** Parses the payload with its event's schema; false when it does not fit. */
async function handle(
  row: { type: AttendeeEventType; payload: unknown },
  view: EffectsView,
  sinks: EffectSinks,
  load: LoadView,
): Promise<boolean> {
  switch (row.type) {
    case 'booking.attendee-added': {
      const parsed = bookingEventPayloadSchemas[row.type].safeParse(row.payload);
      if (parsed.success) await attendeeAdded(view, parsed.data, sinks);
      return parsed.success;
    }
    case 'booking.attendee-cancelled': {
      const parsed = bookingEventPayloadSchemas[row.type].safeParse(row.payload);
      if (parsed.success) await attendeeCancelled(view, parsed.data, sinks);
      return parsed.success;
    }
    case 'booking.attendee-moved': {
      const parsed = bookingEventPayloadSchemas[row.type].safeParse(row.payload);
      if (parsed.success) await attendeeMoved(view, parsed.data, sinks, load);
      return parsed.success;
    }
  }
}
