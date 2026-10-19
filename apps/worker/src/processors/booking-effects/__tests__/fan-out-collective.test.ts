import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import { viewForHost } from '../../../mail/booking-email';
import { calendarSnapshotOf, fanOut } from '../fan-out';
import type { EffectsView, OutboxRow } from '../repository';

/** Phase 13 M2: a collective booking's side effects reach every host. */
const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const HOST = '11111111-1111-4111-8111-111111111111';

const view = (overrides: Partial<EffectsView> = {}): EffectsView => ({
  id: BOOKING,
  uid: 'u',
  icsUid: 'i',
  icsSequence: 1,
  version: 2,
  status: 'CONFIRMED',
  start: 1_000,
  end: 2_000,
  createdAt: 0,
  title: 'Intro',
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
  eventSlug: 'intro',
  previous: null,
  departed: [],
  pending: [],
  approvalExpiresAt: null,
  seatLimit: null,
  seatsTaken: 0,
  showAttendees: false,
  attendees: [
    {
      id: 'att-5',
      name: 'Sam',
      email: 'sam@example.com',
      isGuest: false,
      noShow: false,
      timeZone: null,
    },
    {
      id: 'att-6',
      name: 'Guest',
      email: 'guest@example.com',
      isGuest: true,
      noShow: false,
      timeZone: null,
    },
  ],
  answers: [],
  rootBookingId: BOOKING,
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
  push: vi.fn(() => Promise.resolve()),
  upsertCalendar: vi.fn(() => Promise.resolve()),
  cancelCalendar: vi.fn(() => Promise.resolve()),
  email: vi.fn(() => Promise.resolve()),
  invalidate: vi.fn(() => Promise.resolve()),
  reminders: vi.fn(() => Promise.resolve()),
});

const outbox = (type: string, payload: object): OutboxRow => ({
  id: '22222222-2222-4222-8222-222222222222',
  type,
  aggregateId: BOOKING,
  payload: { bookingId: BOOKING, hostId: HOST, version: 2, ...payload },
});

const CO_HOST = '33333333-3333-4333-8333-333333333333';
const MUTED = '44444444-4444-4444-8444-444444444444';
const coHosts: EffectsView['coHosts'] = [
  {
    userId: CO_HOST,
    name: 'Kim',
    email: 'kim@example.com',
    timeZone: 'Asia/Kolkata',
    timeFormat: 'H12',
    channels: DEFAULT_NOTIFICATION_CHANNELS,
  },
  {
    userId: MUTED,
    name: 'Lee',
    email: 'lee@example.com',
    timeZone: 'UTC',
    timeFormat: 'H24',
    channels: {
      ...DEFAULT_NOTIFICATION_CHANNELS,
      created: { ...DEFAULT_NOTIFICATION_CHANNELS.created, email: false },
    },
  },
];

describe('fan-out of a collective booking (Phase 13 M2)', () => {
  it('emails each co-host who wants it, as their own owner-side email', async () => {
    const recorded = sinks();

    await fanOut(outbox('booking.created', { version: 1 }), view({ coHosts }), recorded);

    const owners = (
      recorded.email.mock.calls as unknown as [
        { audience: string; to: string; hostUserId?: string },
      ][]
    )
      .map(([payload]) => payload)
      .filter((payload) => payload.audience === 'owner');
    expect(owners).toEqual([
      expect.objectContaining({ to: 'jane@example.com' }),
      expect.objectContaining({ to: 'kim@example.com', hostUserId: CO_HOST }),
    ]);
    expect(owners[0]).not.toHaveProperty('hostUserId');
  });

  it('pushes to and invalidates every host', async () => {
    const recorded = sinks();

    await fanOut(outbox('booking.created', { version: 1 }), view({ coHosts }), recorded);

    const pushed = (recorded.push.mock.calls as unknown as [{ userId: string }][]).map(
      ([payload]) => payload.userId,
    );
    expect(pushed).toEqual([HOST, CO_HOST, MUTED]);
    expect(recorded.invalidate).toHaveBeenCalledTimes(3);
  });

  it("invites the co-hosts to the organizer's single Google event", () => {
    const snapshot = calendarSnapshotOf(view({ coHosts }), 1);

    expect(snapshot.userId).toBe(HOST);
    expect(snapshot.event.attendees.map((attendee) => attendee.email)).toEqual([
      'sam@example.com',
      'guest@example.com',
      'kim@example.com',
      'lee@example.com',
    ]);
  });

  it('writes a co-host email with their own name, zone and time format', () => {
    const forKim = viewForHost(view({ coHosts }), CO_HOST);

    expect(forKim).toMatchObject({
      hostName: 'Kim',
      hostEmail: 'kim@example.com',
      hostTimeZone: 'Asia/Kolkata',
      hostTimeFormat: 'H12',
    });
    expect(viewForHost(view({ coHosts }), 'unknown')).toMatchObject({ hostName: 'Jane' });
  });
});
