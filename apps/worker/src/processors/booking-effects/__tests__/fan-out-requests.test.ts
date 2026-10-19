import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import { fanOut, UnknownDomainEventError } from '../fan-out';
import type { EffectsAttendee, EffectsView, OutboxRow } from '../repository';

/** Phase 12 M2: a request and its decline/expiry — emails only, never a calendar event. */
const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const HOST = '11111111-1111-4111-8111-111111111111';
const ANN = '44444444-4444-4444-8444-444444444444';

const person = (id: string, name: string): EffectsAttendee => ({
  id,
  name,
  email: `${name.toLowerCase()}@example.com`,
  isGuest: false,
  noShow: false,
  timeZone: null,
});

const view = (overrides: Partial<EffectsView> = {}): EffectsView => ({
  id: BOOKING,
  uid: 'u',
  icsUid: 'u',
  icsSequence: 0,
  version: 1,
  status: 'PENDING',
  start: 1_000,
  end: 2_000,
  createdAt: 0,
  title: 'Intro',
  hostId: HOST,
  hostName: 'Jane',
  hostEmail: 'jane@example.com',
  hostTimeZone: 'UTC',
  inviteeTimeZone: 'UTC',
  location: { location: { kind: 'google_meet' }, inviteePhone: null },
  meetingUrl: null,
  cancelReason: null,
  cancelledBy: null,
  hostUsername: 'jane',
  hostTimeFormat: 'H24',
  ownerChannels: { ...DEFAULT_NOTIFICATION_CHANNELS, created: { email: false, push: false } },
  eventSlug: 'intro',
  previous: null,
  attendees: [person('a-1', 'Sam')],
  departed: [],
  pending: [],
  approvalExpiresAt: 500,
  seatLimit: null,
  seatsTaken: 0,
  showAttendees: false,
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
  push: vi.fn(() => Promise.resolve()),
});

const outbox = (type: string, payload: object): OutboxRow => ({
  id: '22222222-2222-4222-8222-222222222222',
  type,
  aggregateId: BOOKING,
  payload: { bookingId: BOOKING, hostId: HOST, version: 1, ...payload },
});

const LINKS = { manage: 'v1.m', ics: 'v1.i' };
const REQUEST = { links: LINKS, approve: 'v1.a', decline: 'v1.d', expiresAt: 500 };

interface Email {
  kind: string;
  audience: string;
  to: string;
  links?: unknown;
  expired?: boolean;
}
const emails = (recorded: ReturnType<typeof sinks>) =>
  (recorded.email.mock.calls as unknown as [Email][]).map(([email]) => email);

describe('booking.requested', () => {
  it('tells the invitee it was sent and asks the owner, even with new-booking mail off', async () => {
    const recorded = sinks();

    await fanOut(outbox('booking.requested', REQUEST), view(), recorded);

    expect(emails(recorded)).toEqual([
      expect.objectContaining({
        kind: 'request-received',
        audience: 'invitee',
        to: 'sam@example.com',
        links: LINKS,
      }),
      expect.objectContaining({
        kind: 'approval-requested',
        audience: 'owner',
        links: { approve: 'v1.a', decline: 'v1.d' },
      }),
    ]);
    expect(recorded.upsertCalendar).not.toHaveBeenCalled();
    expect(recorded.reminders).not.toHaveBeenCalled();
    expect(recorded.push).toHaveBeenCalledOnce();
    expect(recorded.invalidate).toHaveBeenCalledOnce();
  });

  it('addresses a group attendee’s request to them', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.requested', { ...REQUEST, attendeeId: ANN }),
      view({ seatLimit: 5, attendees: [], pending: [person(ANN, 'Ann')] }),
      recorded,
    );

    expect(emails(recorded)[0]).toMatchObject({ audience: 'attendee', to: 'ann@example.com' });
  });
});

describe('booking.declined', () => {
  it('tells the invitee about a decline, with the owner’s note', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.declined', { reason: 'DECLINED', message: 'Full' }),
      view({ status: 'DECLINED' }),
      recorded,
    );

    expect(emails(recorded)).toEqual([
      expect.objectContaining({ kind: 'request-declined', expired: false, message: 'Full' }),
    ]);
    expect(recorded.cancelCalendar).not.toHaveBeenCalled();
  });

  it('marks an expiry as such', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.declined', { reason: 'EXPIRED' }),
      view({ status: 'EXPIRED' }),
      recorded,
    );

    expect(emails(recorded)[0]).toMatchObject({ expired: true });
  });

  it('skips a malformed request for good', async () => {
    await expect(fanOut(outbox('booking.requested', {}), view(), sinks())).rejects.toBeInstanceOf(
      UnknownDomainEventError,
    );
  });
});
