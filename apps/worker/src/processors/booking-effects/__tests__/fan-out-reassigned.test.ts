import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import { fanOut } from '../fan-out';
import type { EffectsView, OutboxRow } from '../repository';

/** Phase 13 M3: a round-robin booking moved to another host. */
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

const OLD_HOST = '55555555-5555-4555-8555-555555555555';

const reassigned = (previousHasDestination: boolean) =>
  outbox('booking.reassigned', {
    version: 3,
    previousHostId: OLD_HOST,
    previousHostEmail: 'old@example.com',
    previousHostName: 'Old Host',
    previousHasDestination,
  });

const emails = (recorded: ReturnType<typeof sinks>) =>
  (
    recorded.email.mock.calls as unknown as [
      { kind: string; audience: string; to: string; previousHostName?: string },
    ][]
  ).map(([payload]) => payload);

describe('fan-out of booking.reassigned', () => {
  it("moves the Google event from the old host's calendar to the new host's", async () => {
    const recorded = sinks();

    await fanOut(reassigned(true), view(), recorded);

    expect(recorded.cancelCalendar).toHaveBeenCalledWith({
      bookingId: BOOKING,
      version: 3,
      userId: OLD_HOST,
    });
    expect(recorded.upsertCalendar).toHaveBeenCalledWith(
      expect.objectContaining({ userId: HOST, version: 3 }),
    );
  });

  it('never cancels on an old host without a destination calendar', async () => {
    const recorded = sinks();

    await fanOut(reassigned(false), view(), recorded);

    expect(recorded.cancelCalendar).not.toHaveBeenCalled();
  });

  it('tells the invitee and guests, the new host and the old host', async () => {
    const recorded = sinks();

    await fanOut(reassigned(true), view(), recorded);

    expect(emails(recorded).map((e) => `${e.audience}:${e.kind}:${e.to}`)).toEqual([
      'invitee:details-updated:sam@example.com',
      'guest:details-updated:guest@example.com',
      'owner:reassigned:jane@example.com',
      'owner:reassigned:old@example.com',
    ]);
    expect(emails(recorded)[3]?.previousHostName).toBe('Old Host');
    expect(recorded.invalidate).toHaveBeenCalledTimes(2);
    expect(recorded.reminders).not.toHaveBeenCalled();
  });
});
