import { describe, expect, it, vi } from 'vitest';

import type { CalendarWriteSnapshot } from '@scheduler/jobs';
import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import { calendarSnapshotOf, fanOut, UnknownDomainEventError } from '../fan-out';
import type { EffectsAttendee, EffectsView, OutboxRow } from '../repository';

/** Phase 12 M1: side effects of group sessions and of one attendee joining, leaving or moving. */
const SESSION = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const OTHER = '33333333-3333-4333-8333-333333333333';
const HOST = '11111111-1111-4111-8111-111111111111';
const ANN = '44444444-4444-4444-8444-444444444444';
const BOB = '55555555-5555-4555-8555-555555555555';

const person = (id: string, name: string): EffectsAttendee => ({
  id,
  name,
  email: `${name.toLowerCase()}@example.com`,
  isGuest: false,
  noShow: false,
  timeZone: 'Asia/Kolkata',
});

const session = (overrides: Partial<EffectsView> = {}): EffectsView => ({
  id: SESSION,
  uid: 'u',
  icsUid: 'u',
  icsSequence: 0,
  version: 3,
  status: 'CONFIRMED',
  start: 1_000,
  end: 2_000,
  createdAt: 0,
  title: 'Workshop',
  hostId: HOST,
  hostName: 'Jane',
  hostEmail: 'jane@example.com',
  hostTimeZone: 'UTC',
  inviteeTimeZone: 'UTC',
  location: { location: null, inviteePhone: null },
  meetingUrl: null,
  cancelReason: null,
  cancelledBy: null,
  hostUsername: 'jane',
  hostTimeFormat: 'H24',
  ownerChannels: DEFAULT_NOTIFICATION_CHANNELS,
  eventSlug: 'workshop',
  previous: null,
  attendees: [person(ANN, 'Ann'), person(BOB, 'Bob')],
  departed: [],
  pending: [],
  approvalExpiresAt: null,
  seatLimit: 10,
  seatsTaken: 2,
  showAttendees: false,
  answers: [],
  rootBookingId: SESSION,
  hasDestination: true,
  calendarFailed: false,
  feedback: { mode: 'BUILTIN', url: null },
  coHosts: [],
  occurrenceIndex: null,
  series: null,
  eventTypeId: '22222222-2222-4222-8222-222222222222',
  waitlistEnabled: false,
  ...overrides,
});

const sinks = () => ({
  upsertCalendar: vi.fn(() => Promise.resolve()),
  cancelCalendar: vi.fn(() => Promise.resolve()),
  email: vi.fn(() => Promise.resolve()),
  invalidate: vi.fn(() => Promise.resolve()),
  reminders: vi.fn(() => Promise.resolve()),
  push: vi.fn(() => Promise.resolve()),
});

const outbox = (type: string, payload: object): OutboxRow => ({
  id: '22222222-2222-4222-8222-222222222222',
  type,
  aggregateId: SESSION,
  payload: { bookingId: SESSION, hostId: HOST, version: 3, ...payload },
});

const LINKS = { manage: 'v1.a.b.c', ics: 'v1.d.e.f' };

interface Email {
  kind: string;
  audience: string;
  to: string;
  attendeeId?: string;
  links?: unknown;
}
const emails = (recorded: ReturnType<typeof sinks>) =>
  (recorded.email.mock.calls as unknown as [Email][]).map(([email]) => email);

describe('calendarSnapshotOf a group session', () => {
  it('is titled by the event and keeps attendees off the invite by default', () => {
    const snapshot = calendarSnapshotOf(session(), 3);

    expect(snapshot.event.summary).toBe('Workshop');
    expect(snapshot.event.attendees).toEqual([]);
    expect(snapshot.event.description).toContain('2 of 10 seats taken');
    expect(snapshot.event.description).toContain('ann@example.com');
  });

  it('invites the attendees when the event shows them', () => {
    const snapshot = calendarSnapshotOf(session({ showAttendees: true }), 3);

    expect(snapshot.event.attendees.map((a) => a.email)).toEqual([
      'ann@example.com',
      'bob@example.com',
    ]);
  });
});

describe('a group session opened or cancelled as a whole', () => {
  it('confirms only to the opener, with their links; the owner hears about them', async () => {
    const recorded = sinks();

    await fanOut(outbox('booking.created', { links: LINKS }), session(), recorded);

    expect(emails(recorded)).toEqual([
      expect.objectContaining({
        audience: 'attendee',
        to: 'ann@example.com',
        attendeeId: ANN,
        links: LINKS,
      }),
      expect.objectContaining({ audience: 'owner', attendeeId: ANN }),
    ]);
    expect(recorded.upsertCalendar).toHaveBeenCalledOnce();
    expect(recorded.reminders).toHaveBeenCalledWith({ action: 'schedule', bookingId: SESSION });
  });

  it('tells everyone who had a seat when the owner cancels the session', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.cancelled', { cancelledBy: 'owner' }),
      session({ status: 'CANCELLED' }),
      recorded,
    );

    expect(emails(recorded).map((e) => [e.audience, e.to, e.kind])).toEqual([
      ['attendee', 'ann@example.com', 'cancelled'],
      ['attendee', 'bob@example.com', 'cancelled'],
      ['owner', 'jane@example.com', 'cancelled'],
    ]);
    expect(recorded.cancelCalendar).toHaveBeenCalledOnce();
  });

  it('tells each attendee about a new place when the owner chose to', async () => {
    const recorded = sinks();

    await fanOut(outbox('booking.location-updated', { notify: true }), session(), recorded);

    expect(emails(recorded).map((e) => [e.audience, e.attendeeId])).toEqual([
      ['attendee', ANN],
      ['attendee', BOB],
    ]);
  });
});

describe('one attendee joining, leaving or moving', () => {
  it('a joiner: calendar update, their confirmation with links, the owner told', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.attendee-added', { attendeeId: BOB, links: LINKS }),
      session(),
      recorded,
    );

    expect(recorded.upsertCalendar).toHaveBeenCalledWith(expect.objectContaining({ version: 3 }));
    expect(emails(recorded)).toEqual([
      expect.objectContaining({
        kind: 'confirmation',
        audience: 'attendee',
        to: 'bob@example.com',
        links: LINKS,
      }),
      expect.objectContaining({ kind: 'confirmation', audience: 'owner', attendeeId: BOB }),
    ]);
    expect(recorded.push).toHaveBeenCalledWith(expect.objectContaining({ kind: 'created' }));
    expect(recorded.invalidate).toHaveBeenCalledOnce();
  });

  it('a seat given back: the session goes on, only that attendee hears', async () => {
    const recorded = sinks();
    const view = session({ attendees: [person(BOB, 'Bob')], departed: [person(ANN, 'Ann')] });

    await fanOut(
      outbox('booking.attendee-cancelled', {
        attendeeId: ANN,
        cancelledBy: 'invitee',
        sessionCancelled: false,
      }),
      view,
      recorded,
    );

    expect(recorded.upsertCalendar).toHaveBeenCalledOnce();
    expect(recorded.cancelCalendar).not.toHaveBeenCalled();
    expect(emails(recorded).map((e) => [e.audience, e.to, e.kind])).toEqual([
      ['attendee', 'ann@example.com', 'cancelled'],
      ['owner', 'jane@example.com', 'cancelled'],
    ]);
    expect(recorded.reminders).not.toHaveBeenCalled();
  });

  it('the last seat given back: the calendar event and reminders go', async () => {
    const recorded = sinks();
    const view = session({ status: 'CANCELLED', attendees: [], departed: [person(ANN, 'Ann')] });

    await fanOut(
      outbox('booking.attendee-cancelled', {
        attendeeId: ANN,
        cancelledBy: 'invitee',
        sessionCancelled: true,
      }),
      view,
      recorded,
    );

    expect(recorded.cancelCalendar).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: SESSION, version: 3 }),
    );
    expect(recorded.reminders).toHaveBeenCalledWith({ action: 'cancel', bookingId: SESSION });
  });

  it('a move: both sessions updated, the attendee told with their new links', async () => {
    const recorded = sinks();
    const left = session({ id: OTHER, rootBookingId: OTHER, attendees: [person(BOB, 'Bob')] });
    const load = vi.fn((id: string) => Promise.resolve(id === OTHER ? left : null));

    await fanOut(
      outbox('booking.attendee-moved', {
        attendeeId: ANN,
        previousBookingId: OTHER,
        previousVersion: 7,
        previousSessionCancelled: false,
        links: LINKS,
      }),
      session({ attendees: [person(ANN, 'Ann')] }),
      recorded,
      load,
    );

    const upserts = recorded.upsertCalendar.mock.calls as unknown as [CalendarWriteSnapshot][];
    expect(upserts.map(([s]) => [s.bookingId, s.version])).toEqual([
      [SESSION, 3],
      [OTHER, 7],
    ]);
    expect(emails(recorded)[0]).toMatchObject({
      kind: 'rescheduled',
      audience: 'attendee',
      to: 'ann@example.com',
      previousBookingId: OTHER,
      links: LINKS,
    });
    expect(recorded.reminders).toHaveBeenCalledWith({ action: 'schedule', bookingId: SESSION });
  });

  it('a move out of the last seat cancels the old session’s event and reminders', async () => {
    const recorded = sinks();
    const left = session({ id: OTHER, rootBookingId: OTHER, status: 'CANCELLED', attendees: [] });

    await fanOut(
      outbox('booking.attendee-moved', {
        attendeeId: ANN,
        previousBookingId: OTHER,
        previousVersion: 9,
        previousSessionCancelled: true,
      }),
      session({ attendees: [person(ANN, 'Ann')] }),
      recorded,
      () => Promise.resolve(left),
    );

    expect(recorded.cancelCalendar).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: OTHER, version: 9 }),
    );
    expect(recorded.reminders).toHaveBeenCalledWith({ action: 'cancel', bookingId: OTHER });
  });

  it('skips a malformed attendee event for good', async () => {
    await expect(
      fanOut(outbox('booking.attendee-added', { attendeeId: 'nope' }), session(), sinks()),
    ).rejects.toBeInstanceOf(UnknownDomainEventError);
  });
});
