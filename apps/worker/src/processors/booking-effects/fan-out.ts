import { bookingEventPayloadSchemas, isBookingEventType } from '@scheduler/jobs';
import type { BookingEmailKind, BookingEventPayload, BookingEventType } from '@scheduler/jobs';

import { calendarSnapshotOf, seriesSnapshotOf } from './calendar-snapshot';
import type { EffectSinks, ReminderEffect } from './effect-sinks';
import { fanOutAttendeeEvent, isAttendeeEvent } from './group-fan-out';
import type { LoadView } from './group-fan-out';
import type { EffectsView, OutboxRow } from './repository';
import { fanOutRequestEvent, isRequestEvent } from './request-fan-out';

export type { EffectSinks, ReminderEffect } from './effect-sinks';
export { calendarSnapshotOf, seriesSnapshotOf } from './calendar-snapshot';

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

/**
 * The calendar side of a booking change. Phase 13 M5: a date of a series' rule lives in the
 * series' one Google event (rewritten with its new EXDATEs, or cancelled once no date is live);
 * a detached date has its own event and also changes the series' (its original date leaves it).
 */
async function calendarEffects(
  view: EffectsView,
  action: 'upsert' | 'cancel',
  version: number,
  sinks: EffectSinks,
): Promise<void> {
  if (!view.hasDestination) return;
  const { series } = view;
  if (series !== null) {
    await (series.status === 'CANCELLED'
      ? sinks.cancelCalendar({
          bookingId: series.anchorBookingId,
          seriesId: series.id,
          version: series.version,
          userId: view.hostId,
        })
      : sinks.upsertCalendar(seriesSnapshotOf(view, series)));
    if (view.occurrenceIndex !== null) return;
  }
  if (action === 'cancel') {
    await sinks.cancelCalendar({ bookingId: view.rootBookingId, version, userId: view.hostId });
  } else {
    await sinks.upsertCalendar(calendarSnapshotOf(view, version));
  }
}

/** One email kind to the invitee (with links), the owner, each co-host and each guest. */
async function emailEveryone(
  view: EffectsView,
  base: { bookingId: string; version: number; kind: BookingEmailKind; seriesBookingIds?: string[] },
  channel: 'created' | 'rescheduled' | 'cancelled',
  links: BookingEventPayloadLinks,
  sinks: EffectSinks,
) {
  const [invitee, ...rest] = view.attendees;
  if (invitee !== undefined) {
    await sinks.email({
      ...base,
      audience: 'invitee',
      to: invitee.email,
      ...(links === undefined ? {} : { links }),
    });
  }
  if (view.ownerChannels[channel].email) {
    await sinks.email({ ...base, audience: 'owner', to: view.hostEmail });
  }
  for (const host of view.coHosts) {
    if (!host.channels[channel].email) continue;
    await sinks.email({ ...base, audience: 'owner', to: host.email, hostUserId: host.userId });
  }
  for (const guest of rest.filter((attendee) => attendee.isGuest)) {
    await sinks.email({ ...base, audience: 'guest', to: guest.email });
  }
}

/**
 * Phase 13 M5: a series was booked. One recurring Google event, one confirmation listing every
 * date (to each person), a set of reminders per date, and one push.
 */
async function fanOutSeriesCreated(
  payload: BookingEventPayload<'booking.series-created'>,
  view: EffectsView,
  sinks: EffectSinks,
  eventId: string,
): Promise<void> {
  await calendarEffects(view, 'upsert', payload.version, sinks);
  await emailEveryone(
    view,
    {
      bookingId: view.id,
      version: payload.version,
      kind: 'confirmation',
      seriesBookingIds: payload.bookingIds,
    },
    'created',
    payload.links,
    sinks,
  );
  for (const bookingId of payload.bookingIds)
    await sinks.reminders({ action: 'schedule', bookingId });
  for (const userId of [view.hostId, ...view.coHosts.map((host) => host.userId)]) {
    await sinks.push?.({ userId, kind: 'created', bookingId: view.id });
    await sinks.invalidate(userId, eventId);
  }
}

/**
 * Phase 13 M5: "cancel all future". The series' event is rewritten (UNTIL) or cancelled, each
 * detached date's own event is cancelled, one cancellation lists the dates, their reminders go.
 */
async function fanOutSeriesCancelled(
  payload: BookingEventPayload<'booking.series-cancelled'>,
  view: EffectsView,
  sinks: EffectSinks,
  load: LoadView,
  eventId: string,
): Promise<void> {
  await calendarEffects(view, 'cancel', payload.version, sinks);
  for (const bookingId of payload.bookingIds.filter((id) => id !== view.id)) {
    const date = await load(bookingId);
    if (date?.hasDestination === true && date.occurrenceIndex === null) {
      await sinks.cancelCalendar({
        bookingId: date.rootBookingId,
        version: date.version,
        userId: date.hostId,
      });
    }
  }
  await emailEveryone(
    view,
    {
      bookingId: view.id,
      version: payload.version,
      kind: 'cancelled',
      seriesBookingIds: payload.bookingIds,
    },
    'cancelled',
    undefined,
    sinks,
  );
  for (const bookingId of payload.bookingIds)
    await sinks.reminders({ action: 'cancel', bookingId });
  for (const userId of [view.hostId, ...view.coHosts.map((host) => host.userId)]) {
    await sinks.push?.({ userId, kind: 'cancelled', bookingId: view.id });
    await sinks.invalidate(userId, eventId);
  }
}

/** Phase 13 M6: changes that free a time (or a seat) of an event. */
const FREES_TIME: ReadonlySet<string> = new Set([
  'booking.cancelled',
  'booking.declined',
  'booking.attendee-cancelled',
  'booking.attendee-moved',
  'booking.rescheduled',
  'booking.series-cancelled',
]);

/**
 * Phase 13 M6: each time this change freed goes to its event's waitlist (an offer job per time;
 * the job decides whether it is really free and who is next). A reschedule or a move frees the
 * time left; "all future" every date it cancelled.
 */
async function offerFreedTimes(
  row: OutboxRow,
  view: EffectsView,
  sinks: EffectSinks,
  load: LoadView,
): Promise<void> {
  if (sinks.waitlist === undefined || !FREES_TIME.has(row.type)) return;
  const payload = row.payload as { previousBookingId?: unknown; bookingIds?: unknown };
  const freed: EffectsView[] = [];
  if (row.type === 'booking.rescheduled' || row.type === 'booking.attendee-moved') {
    const left =
      typeof payload.previousBookingId === 'string' ? await load(payload.previousBookingId) : null;
    if (left !== null) freed.push(left);
  } else if (row.type === 'booking.series-cancelled' && Array.isArray(payload.bookingIds)) {
    for (const id of payload.bookingIds) {
      const date = id === view.id ? view : await load(String(id));
      if (date !== null) freed.push(date);
    }
  } else {
    freed.push(view);
  }
  for (const time of freed.filter((candidate) => candidate.waitlistEnabled)) {
    await sinks.waitlist({ eventTypeId: time.eventTypeId, slotStartUtc: time.start });
  }
}

/** Unknown or malformed outbox rows can never succeed: the relay records them and moves on. */
export class UnknownDomainEventError extends Error {
  override readonly name = 'UnknownDomainEventError';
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
  if (view.seatLimit !== null) {
    for (const attendee of view.attendees)
      await sinks.email({
        ...base,
        audience: 'attendee',
        attendeeId: attendee.id,
        to: attendee.email,
      });
    return;
  }
  const [invitee, ...rest] = view.attendees;
  if (invitee !== undefined) await sinks.email({ ...base, audience: 'invitee', to: invitee.email });
  for (const guest of rest.filter((attendee) => attendee.isGuest)) {
    await sinks.email({ ...base, audience: 'guest', to: guest.email });
  }
}

/**
 * Phase 13 M3: a round-robin booking changed hosts (same time). Its Google event leaves the old
 * host's calendar and is written to the new host's (a new Meet link with it); the invitee and
 * guests are told the details changed; the new host gets the confirmation, the old host a
 * "moved to …" email (each by their own preferences for new / cancelled bookings).
 */
async function fanOutReassigned(
  payload: BookingEventPayload<'booking.reassigned'>,
  view: EffectsView,
  sinks: EffectSinks,
  eventId: string,
): Promise<void> {
  const { version, previousHostId } = payload;
  if (payload.previousHasDestination) {
    await sinks.cancelCalendar({ bookingId: view.rootBookingId, version, userId: previousHostId });
  }
  if (view.hasDestination) await sinks.upsertCalendar(calendarSnapshotOf(view, version));
  const base = { bookingId: view.id, version };
  const [invitee, ...rest] = view.attendees;
  if (invitee !== undefined) {
    await sinks.email({ ...base, kind: 'details-updated', audience: 'invitee', to: invitee.email });
  }
  for (const guest of rest.filter((attendee) => attendee.isGuest)) {
    await sinks.email({ ...base, kind: 'details-updated', audience: 'guest', to: guest.email });
  }
  if (view.ownerChannels.created.email) {
    await sinks.email({ ...base, kind: 'reassigned', audience: 'owner', to: view.hostEmail });
  }
  await sinks.email({
    ...base,
    kind: 'reassigned',
    audience: 'owner',
    to: payload.previousHostEmail,
    previousHostName: payload.previousHostName,
  });
  await sinks.push?.({ userId: view.hostId, kind: 'created', bookingId: view.id });
  await sinks.push?.({ userId: previousHostId, kind: 'cancelled', bookingId: view.id });
  await sinks.invalidate(view.hostId, eventId);
  await sinks.invalidate(previousHostId, eventId);
}

/**
 * Phase 12: who hears about a group session being opened or cancelled as a whole. The opener
 * (the session's only attendee when it was created) gets their links; a cancelled session tells
 * everyone who still had a seat.
 */
async function emailSession(
  view: EffectsView,
  base: { bookingId: string; version: number; kind: BookingEmailKind },
  links: BookingEventPayloadLinks,
  sinks: EffectSinks,
) {
  const opening = base.kind === 'confirmation';
  const [opener] = view.attendees;
  const recipients = opening ? (opener === undefined ? [] : [opener]) : view.attendees;
  for (const attendee of recipients) {
    await sinks.email({
      ...base,
      audience: 'attendee',
      attendeeId: attendee.id,
      to: attendee.email,
      ...(opening && links !== undefined ? { links } : {}),
    });
  }
  const push = opening ? 'created' : 'cancelled';
  if (view.ownerChannels[push].email) {
    await sinks.email({
      ...base,
      audience: 'owner',
      to: view.hostEmail,
      ...(opening && opener !== undefined ? { attendeeId: opener.id } : {}),
    });
  }
}

type BookingEventPayloadLinks = { manage: string; ics: string } | undefined;

/**
 * One outbox event → its side-effect jobs: the calendar write (when the owner has a destination
 * calendar), emails to the invitee, the owner and each guest, and a backup cache bump. Phase 12
 * attendee events need `load` (the session an attendee left).
 */
export async function fanOut(
  row: OutboxRow,
  view: EffectsView,
  sinks: EffectSinks,
  load: LoadView = () => Promise.resolve(null),
): Promise<void> {
  const { type } = row;
  if (!isBookingEventType(type)) throw new UnknownDomainEventError(`Unknown domain event ${type}`);
  await offerFreedTimes(row, view, sinks, load);
  if (isAttendeeEvent(type)) {
    if (!(await fanOutAttendeeEvent({ ...row, type }, view, sinks, load)))
      throw new UnknownDomainEventError(`Malformed ${type} payload`);
    return;
  }
  if (isRequestEvent(type)) {
    if (!(await fanOutRequestEvent({ ...row, type }, view, sinks)))
      throw new UnknownDomainEventError(`Malformed ${type} payload`);
    return;
  }
  const parsed = bookingEventPayloadSchemas[type].safeParse(row.payload);
  if (!parsed.success) throw new UnknownDomainEventError(`Malformed ${type} payload`);
  const { version } = parsed.data;
  if (type === 'booking.calendar-restore') {
    // Phase 9 M3 "keep": the Google event was moved or deleted outside the app; put it back.
    if (view.hasDestination && 'requestedAt' in parsed.data) {
      await sinks.upsertCalendar(calendarSnapshotOf(view, version), {
        restoreRequestedAt: parsed.data.requestedAt,
      });
    }
    return;
  }
  if (type === 'booking.no-show') return; // Phase 14 workflows consume it; nothing to send.
  if (type === 'booking.reassigned') {
    if ('previousHostId' in parsed.data) await fanOutReassigned(parsed.data, view, sinks, row.id);
    return;
  }
  if (type === 'booking.series-created') {
    const series = bookingEventPayloadSchemas[type].parse(row.payload);
    await fanOutSeriesCreated(series, view, sinks, row.id);
    return;
  }
  if (type === 'booking.series-cancelled') {
    const series = bookingEventPayloadSchemas[type].parse(row.payload);
    await fanOutSeriesCancelled(series, view, sinks, load, row.id);
    return;
  }
  if (type === 'booking.location-updated') {
    await fanOutLocationUpdate(view, version, 'notify' in parsed.data && parsed.data.notify, sinks);
    return;
  }
  const links = 'links' in parsed.data ? parsed.data.links : undefined;
  const rescheduleRequest =
    'rescheduleRequest' in parsed.data ? parsed.data.rescheduleRequest : undefined;

  await calendarEffects(view, type === 'booking.cancelled' ? 'cancel' : 'upsert', version, sinks);

  const kind = EMAIL_KIND[type];
  const base = { bookingId: view.id, version, kind };
  const [invitee, ...rest] = view.attendees;
  if (view.seatLimit !== null) {
    await emailSession(view, base, links, sinks);
  } else if (invitee !== undefined && rescheduleRequest !== undefined) {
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
  if (view.seatLimit === null && view.ownerChannels[PUSH_KIND[type]].email) {
    await sinks.email({ ...base, audience: 'owner', to: view.hostEmail });
  }
  // Phase 13 M2: each co-host of a collective booking, by their own preferences.
  for (const host of view.coHosts) {
    if (!host.channels[PUSH_KIND[type]].email) continue;
    await sinks.email({ ...base, audience: 'owner', to: host.email, hostUserId: host.userId });
  }
  for (const guest of rest.filter((attendee) => attendee.isGuest)) {
    await sinks.email({ ...base, audience: 'guest', to: guest.email });
  }
  const previousBookingId =
    'previousBookingId' in parsed.data && typeof parsed.data.previousBookingId === 'string'
      ? parsed.data.previousBookingId
      : undefined;
  await sinks.reminders(reminderEffectOf(type, view.id, previousBookingId));
  for (const userId of [view.hostId, ...view.coHosts.map((host) => host.userId)]) {
    await sinks.push?.({ userId, kind: PUSH_KIND[type], bookingId: view.id });
    await sinks.invalidate(userId, row.id);
  }
}
