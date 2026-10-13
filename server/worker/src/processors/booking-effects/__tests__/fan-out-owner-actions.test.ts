import { describe, expect, it, vi } from 'vitest';

import { fanOut } from '../fan-out';
import type { EffectsView, OutboxRow } from '../repository';

/** Phase 10 M3: request reschedule, location edits and no-show marks. */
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
    eventSlug: 'intro',
    previous: null,
    attendees: [
      { name: 'Sam', email: 'sam@example.com', isGuest: false, noShow: false },
      { name: 'Guest', email: 'guest@example.com', isGuest: true, noShow: false },
    ],
    answers: [],
    rootBookingId: BOOKING,
    hasDestination: true,
    calendarFailed: false,
    feedback: { mode: 'BUILTIN', url: null },
    ...overrides,
  }) as EffectsView;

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
