import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';
import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import { fanOut } from '../fan-out';
import type { EffectsView, OutboxRow } from '../repository';

/** Phase 13 M6: a change that frees a time of a waitlist event offers it to the waitlist. */
const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const LEFT = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c11';
const HOST = '11111111-1111-4111-8111-111111111111';
const EVENT = '22222222-2222-4222-8222-222222222222';
const TEN = fromIsoUtc('2026-10-05T10:00:00Z');
const ELEVEN = fromIsoUtc('2026-10-05T11:00:00Z');

const view = (overrides: Partial<EffectsView> = {}): EffectsView => ({
  id: BOOKING,
  uid: 'u',
  icsUid: 'u',
  icsSequence: 0,
  version: 1,
  status: 'CONFIRMED',
  start: TEN,
  end: TEN + 1_800_000,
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
      id: 'a1',
      name: 'Sam',
      email: 'sam@example.com',
      isGuest: false,
      noShow: false,
      timeZone: null,
    },
  ],
  answers: [],
  rootBookingId: BOOKING,
  hasDestination: false,
  calendarFailed: false,
  feedback: { mode: 'BUILTIN', url: null },
  coHosts: [],
  occurrenceIndex: null,
  series: null,
  eventTypeId: EVENT,
  waitlistEnabled: true,
  ...overrides,
});

const done = (_input: unknown) => Promise.resolve();
const sinks = () => ({
  push: vi.fn(done),
  upsertCalendar: vi.fn(done),
  cancelCalendar: vi.fn(done),
  email: vi.fn(done),
  invalidate: vi.fn((_hostId: string, _eventId: string) => Promise.resolve()),
  reminders: vi.fn(done),
  waitlist: vi.fn(done),
});

const outbox = (type: string, payload: object): OutboxRow => ({
  id: '33333333-3333-4333-8333-333333333333',
  type,
  aggregateId: BOOKING,
  payload: { bookingId: BOOKING, hostId: HOST, version: 2, ...payload },
});

describe('offering freed times to the waitlist', () => {
  it('a cancelled booking frees its time', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.cancelled', { cancelledBy: 'invitee' }),
      view({ status: 'CANCELLED' }),
      recorded,
    );

    expect(recorded.waitlist).toHaveBeenCalledWith({ eventTypeId: EVENT, slotStartUtc: TEN });
  });

  it('a reschedule frees the time it left', async () => {
    const recorded = sinks();
    const left = view({ id: LEFT, start: ELEVEN });

    await fanOut(
      outbox('booking.rescheduled', { previousBookingId: LEFT }),
      view(),
      recorded,
      (bookingId) => Promise.resolve(bookingId === LEFT ? left : null),
    );

    expect(recorded.waitlist).toHaveBeenCalledWith({ eventTypeId: EVENT, slotStartUtc: ELEVEN });
  });

  it('frees nothing for an event without a waitlist, or for a new booking', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.cancelled', { cancelledBy: 'owner' }),
      view({ waitlistEnabled: false, status: 'CANCELLED' }),
      recorded,
    );
    await fanOut(outbox('booking.created', {}), view(), recorded);

    expect(recorded.waitlist).not.toHaveBeenCalled();
  });
});
