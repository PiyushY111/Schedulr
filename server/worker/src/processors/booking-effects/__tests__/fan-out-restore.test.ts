import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import { fanOut } from '../fan-out';
import type { EffectsView, OutboxRow } from '../repository';

/** Phase 9 M3: "keep" re-writes the booking's Google event and does nothing else. */
const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const HOST = '11111111-1111-4111-8111-111111111111';

const view = (overrides: Partial<EffectsView> = {}) =>
  ({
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
    attendees: [{ name: 'Sam', email: 'sam@example.com', isGuest: false }],
    answers: [],
    rootBookingId: BOOKING,
    hasDestination: true,
    ...overrides,
  }) as EffectsView;

const sinks = () => ({
  upsertCalendar: vi.fn(() => Promise.resolve()),
  cancelCalendar: vi.fn(() => Promise.resolve()),
  email: vi.fn(() => Promise.resolve()),
  invalidate: vi.fn(() => Promise.resolve()),
  reminders: vi.fn(() => Promise.resolve()),
});

const row: OutboxRow = {
  id: '22222222-2222-4222-8222-222222222222',
  type: 'booking.calendar-restore',
  aggregateId: BOOKING,
  payload: { bookingId: BOOKING, hostId: HOST, version: 2, requestedAt: 5_000 },
};

describe('fan-out of booking.calendar-restore', () => {
  it('only re-writes the calendar event, under a write of its own', async () => {
    const recorded = sinks();

    await fanOut(row, view(), recorded);

    expect(recorded.upsertCalendar).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: BOOKING, version: 2 }),
      { restoreRequestedAt: 5_000 },
    );
    expect(recorded.email).not.toHaveBeenCalled();
    expect(recorded.reminders).not.toHaveBeenCalled();
    expect(recorded.cancelCalendar).not.toHaveBeenCalled();
  });

  it('does nothing without a destination calendar', async () => {
    const recorded = sinks();

    await fanOut(row, view({ hasDestination: false }), recorded);

    expect(recorded.upsertCalendar).not.toHaveBeenCalled();
  });
});
