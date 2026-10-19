import { vi } from 'vitest';

import type { BookingRecord, BookingTx } from '../../booking.repository';
import type { BookingActionDeps } from '../context';

export const HOST = '11111111-1111-4111-8111-111111111111';
export const BOOKING = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
export const NOW = Date.UTC(2026, 9, 6, 12);
const HOUR = 3_600_000;

export const record = (overrides: Partial<BookingRecord> = {}): BookingRecord => ({
  id: BOOKING,
  uid: 'uid-1',
  icsUid: 'uid-1',
  icsSequence: 0,
  version: 1,
  status: 'CONFIRMED',
  start: NOW + 24 * HOUR,
  end: NOW + 25 * HOUR,
  durationMin: 60,
  title: 'Intro',
  eventTypeId: '22222222-2222-4222-8222-222222222222',
  hostId: HOST,
  hostIds: [HOST],
  eventKind: 'ONE_ON_ONE',
  hostName: 'Jane',
  username: 'jane',
  eventSlug: 'intro',
  inviteeTimeZone: 'UTC',
  location: { location: { kind: 'google_meet' }, inviteePhone: null },
  meetingUrl: 'https://meet.google.com/abc-defg-hij',
  externalEventId: null,
  rescheduleCount: 0,
  rescheduledFromId: null,
  singleUseLinkId: null,
  cancelReason: null,
  cancelledBy: null,
  cancelledAt: null,
  seatLimit: null,
  seatsTaken: 0,
  seriesId: null,
  occurrenceIndex: null,
  recurrenceId: null,
  attendees: [
    {
      id: 'att-1',
      name: 'Sam',
      email: 'sam@example.test',
      isGuest: false,
      timeZone: 'UTC',
      noShow: false,
      status: 'CONFIRMED' as const,
      rescheduleCount: 0,
    },
  ],
  answers: [],
  ...overrides,
});

export type FakeTx = { [K in keyof BookingTx]: ReturnType<typeof vi.fn> } & {
  slots: never;
  holds: never;
  group: never;
  roundRobin: never;
  series: never;
  waitlist: never;
};

export function fakeTx(current: BookingRecord | null): FakeTx {
  return {
    slots: undefined as never,
    holds: undefined as never,
    group: undefined as never,
    roundRobin: undefined as never,
    series: undefined as never,
    waitlist: undefined as never,
    linkRoutingSubmission: vi.fn(() => Promise.resolve(false)),
    decideRequest: vi.fn(),
    requestState: vi.fn(),
    revokeOwnTokens: vi.fn(() => Promise.resolve()),
    addOwnTokens: vi.fn(() => Promise.resolve()),
    insert: vi.fn(),
    lockBooking: vi.fn(() => Promise.resolve(current)),
    supersede: vi.fn(),
    revokeTokens: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(() => Promise.resolve()),
    outbox: vi.fn(() => Promise.resolve()),
    addToken: vi.fn(() => Promise.resolve()),
    addHistory: vi.fn(() => Promise.resolve()),
    changeLocation: vi.fn(() => Promise.resolve()),
    setNoShow: vi.fn(() => Promise.resolve(true)),
    countHistory: vi.fn(() => Promise.resolve(0)),
    consumeRescheduleRequest: vi.fn(() => Promise.resolve(null)),
    consumeLink: vi.fn(() => Promise.resolve(true)),
    lockPoll: vi.fn(() => Promise.resolve(null)),
    finalizePoll: vi.fn(() => Promise.resolve()),
    linkTimestamps: vi.fn(() => Promise.resolve(null)),
    consumeSnippet: vi.fn(() => Promise.resolve(true)),
    snippetTimestamps: vi.fn(() => Promise.resolve(null)),
  };
}

export function fakeDeps(booking: BookingRecord | null, tx = fakeTx(booking)) {
  const deps: BookingActionDeps = {
    bookings: {
      withHostLock: vi.fn((_hostId: string, work: (t: BookingTx) => Promise<unknown>) =>
        work(tx as unknown as BookingTx),
      ) as unknown as BookingActionDeps['bookings']['withHostLock'],
    },
    owned: vi.fn(() =>
      booking === null ? Promise.reject(new Error('not found')) : Promise.resolve(booking),
    ),
    clock: { now: () => NOW },
    cipher: { encrypt: vi.fn((plain: string, aad: string) => `enc(${plain}|${aad})`) },
    links: { webUrl: 'https://app.test', apiUrl: 'https://api.test' },
    onAvailabilityChange: vi.fn(() => Promise.resolve()),
    afterCommit: vi.fn(() => Promise.resolve()),
  };
  return { deps, tx };
}
