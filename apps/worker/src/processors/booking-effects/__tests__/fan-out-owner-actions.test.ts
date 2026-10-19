import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import { fanOut } from '../fan-out';
import type { EffectsView, OutboxRow } from '../repository';

/** Phase 10 M3: request reschedule, location edits and no-show marks. */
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

const kinds = (recorded: ReturnType<typeof sinks>) =>
  (recorded.email.mock.calls as unknown as [{ kind: string; audience: string }][]).map(
    ([{ kind, audience }]) => `${audience}:${kind}`,
  );

describe('fan-out of a reschedule request (booking.cancelled + rescheduleRequest)', () => {
  it('sends the invitee the request (with the link and note), others the cancellation', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.cancelled', {
        cancelledBy: 'owner',
        rescheduleRequest: { link: 'v1.iv.ct.tag', message: 'Sorry!' },
      }),
      view({ status: 'CANCELLED' }),
      recorded,
    );

    expect(kinds(recorded)).toEqual([
      'invitee:reschedule-requested',
      'owner:cancelled',
      'guest:cancelled',
    ]);
    expect(recorded.email).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'reschedule-requested',
        links: { reschedule: 'v1.iv.ct.tag' },
        message: 'Sorry!',
      }),
    );
    expect(recorded.cancelCalendar).toHaveBeenCalled();
    expect(recorded.reminders).toHaveBeenCalledWith({ action: 'cancel', bookingId: BOOKING });
  });
});

describe('fan-out of booking.location-updated', () => {
  it('updates the calendar and emails invitee and guests when asked', async () => {
    const recorded = sinks();

    await fanOut(outbox('booking.location-updated', { notify: true }), view(), recorded);

    expect(recorded.upsertCalendar).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: BOOKING, version: 2 }),
    );
    expect(kinds(recorded)).toEqual(['invitee:details-updated', 'guest:details-updated']);
    expect(recorded.reminders).not.toHaveBeenCalled();
  });

  it('only updates the calendar when the owner chose not to email', async () => {
    const recorded = sinks();

    await fanOut(outbox('booking.location-updated', { notify: false }), view(), recorded);

    expect(recorded.upsertCalendar).toHaveBeenCalled();
    expect(recorded.email).not.toHaveBeenCalled();
  });
});

describe('fan-out of booking.no-show', () => {
  it('has no side effects yet (Phase 14 workflows consume it)', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.no-show', { attendeeEmail: 'sam@example.com', noShow: true }),
      view(),
      recorded,
    );

    for (const sink of Object.values(recorded)) expect(sink).not.toHaveBeenCalled();
  });
});

describe('fan-out → browser push (Phase 10 M4)', () => {
  it.each([
    ['booking.created', {}, 'created'],
    ['booking.cancelled', { cancelledBy: 'invitee' }, 'cancelled'],
  ] as const)('%s pushes "%s" to the owner', async (type, payload, kind) => {
    const recorded = { ...sinks(), push: vi.fn(() => Promise.resolve()) };

    await fanOut(outbox(type, payload), view(), recorded);

    expect(recorded.push).toHaveBeenCalledWith({ userId: HOST, kind, bookingId: BOOKING });
  });

  it('pushes nothing for a location change', async () => {
    const recorded = { ...sinks(), push: vi.fn(() => Promise.resolve()) };

    await fanOut(outbox('booking.location-updated', { notify: true }), view(), recorded);

    expect(recorded.push).not.toHaveBeenCalled();
  });
});

describe('owner notification channels (Phase 10 M5)', () => {
  const created = outbox('booking.created', {});

  it('emails the owner about a booking change by default', async () => {
    const recorded = sinks();

    await fanOut(created, view(), recorded);

    expect(kinds(recorded)).toContain('owner:confirmation');
  });

  it('skips only the owner’s email when they turned email off for that kind', async () => {
    const recorded = sinks();
    const ownerChannels = {
      ...DEFAULT_NOTIFICATION_CHANNELS,
      created: { email: false, push: true },
    };

    await fanOut(created, view({ ownerChannels }), recorded);

    expect(kinds(recorded)).toEqual(['invitee:confirmation', 'guest:confirmation']);
  });

  it('decides per kind: email off for cancellations still emails a new booking', async () => {
    const recorded = sinks();
    const ownerChannels = {
      ...DEFAULT_NOTIFICATION_CHANNELS,
      cancelled: { email: false, push: false },
    };

    await fanOut(created, view({ ownerChannels }), recorded);
    await fanOut(
      outbox('booking.cancelled', { cancelledBy: 'invitee' }),
      view({ ownerChannels, status: 'CANCELLED' }),
      recorded,
    );

    expect(kinds(recorded)).toEqual([
      'invitee:confirmation',
      'owner:confirmation',
      'guest:confirmation',
      'invitee:cancelled',
      'guest:cancelled',
    ]);
  });
});
