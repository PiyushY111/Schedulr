import { bookingEventPayloadSchemas } from '@scheduler/jobs';
import type { BookingEventPayload } from '@scheduler/jobs';

import type { EffectSinks } from './effect-sinks';
import type { EffectsAttendee, EffectsView } from './repository';

/** Phase 12 M2 events about a request waiting for (or refused by) the owner. */
export const REQUEST_EVENTS = ['booking.requested', 'booking.declined'] as const;
export type RequestEventType = (typeof REQUEST_EVENTS)[number];

export const isRequestEvent = (type: string): type is RequestEventType =>
  (REQUEST_EVENTS as readonly string[]).includes(type);

/** Who asked: the group attendee named by the event, or the booking's invitee. */
function requesterOf(
  view: EffectsView,
  attendeeId: string | undefined,
): EffectsAttendee | undefined {
  if (attendeeId !== undefined) {
    return [...view.pending, ...view.attendees, ...view.departed].find((a) => a.id === attendeeId);
  }
  return view.attendees.find((attendee) => !attendee.isGuest) ?? view.attendees[0];
}

/**
 * A new request: no calendar event, no Meet link, no reminders. The invitee hears it was sent
 * (their manage link withdraws it); the owner gets one-click approve / decline links whatever
 * their notification choices (only they can answer it), and a push.
 */
async function requested(
  view: EffectsView,
  payload: BookingEventPayload<'booking.requested'>,
  sinks: EffectSinks,
) {
  const requester = requesterOf(view, payload.attendeeId);
  const base = {
    bookingId: view.id,
    version: payload.version,
    ...(payload.attendeeId === undefined ? {} : { attendeeId: payload.attendeeId }),
  };
  if (requester !== undefined) {
    await sinks.email({
      ...base,
      kind: 'request-received',
      audience: payload.attendeeId === undefined ? 'invitee' : 'attendee',
      to: requester.email,
      ...(payload.links === undefined ? {} : { links: payload.links }),
    });
  }
  await sinks.email({
    ...base,
    kind: 'approval-requested',
    audience: 'owner',
    to: view.hostEmail,
    links: { approve: payload.approve, decline: payload.decline },
  });
  await sinks.push?.({ userId: view.hostId, kind: 'created', bookingId: view.id });
}

/** A declined or expired request: the invitee hears it (with the owner's note); the time is free. */
async function declined(
  view: EffectsView,
  payload: BookingEventPayload<'booking.declined'>,
  sinks: EffectSinks,
) {
  const requester = requesterOf(view, payload.attendeeId);
  if (requester === undefined) return;
  await sinks.email({
    bookingId: view.id,
    version: payload.version,
    kind: 'request-declined',
    audience: payload.attendeeId === undefined ? 'invitee' : 'attendee',
    to: requester.email,
    expired: payload.reason === 'EXPIRED',
    ...(payload.attendeeId === undefined ? {} : { attendeeId: payload.attendeeId }),
    ...(payload.message === undefined ? {} : { message: payload.message }),
  });
}

/** Phase 12 M2: a request's side effects; false when the payload does not fit its schema. */
export async function fanOutRequestEvent(
  row: { id: string; type: RequestEventType; payload: unknown },
  view: EffectsView,
  sinks: EffectSinks,
): Promise<boolean> {
  if (row.type === 'booking.requested') {
    const parsed = bookingEventPayloadSchemas[row.type].safeParse(row.payload);
    if (!parsed.success) return false;
    await requested(view, parsed.data, sinks);
  } else {
    const parsed = bookingEventPayloadSchemas[row.type].safeParse(row.payload);
    if (!parsed.success) return false;
    await declined(view, parsed.data, sinks);
  }
  await sinks.invalidate(view.hostId, row.id);
  return true;
}
