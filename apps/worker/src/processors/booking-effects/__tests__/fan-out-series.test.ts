import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';
import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import { fanOut, seriesSnapshotOf } from '../fan-out';
import type { EffectsSeries, EffectsView, OutboxRow } from '../repository';

/**
 * Phase 13 M5: a series has one recurring Google event (D6) and one email per change; each
 * date keeps its own reminders. A detached date has an event of its own.
 */
const DATES = ['2026-10-05', '2026-10-12', '2026-10-19'];
const IDS = [
  '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10',
  '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c11',
  '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c12',
];
const SERIES_ID = '5e1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const HOST = '11111111-1111-4111-8111-111111111111';
const at = (date: string) => fromIsoUtc(`${date}T10:00:00Z`);
const id = (index: number) => IDS[index] ?? '';

const series = (overrides: Partial<EffectsSeries> = {}): EffectsSeries => ({
  id: SERIES_ID,
  freq: 'WEEKLY',
  count: 3,
  timeZone: 'Europe/Berlin',
  status: 'ACTIVE',
  until: null,
  icsUid: 'series-ics',
  icsSequence: 0,
  version: 1,
  meetingUrl: null,
  anchorBookingId: id(0),
  dates: DATES.map((date, index) => ({
    index,
    ruleStart: at(date),
    ruleEnd: at(date) + 1_800_000,
    holderId: id(index),
    holderStart: at(date),
    holderEnd: at(date) + 1_800_000,
    holderStatus: 'CONFIRMED',
    moved: false,
  })),
  ...overrides,
});

const dateAt = (index: number) => {
  const date = series().dates[index];
  if (date === undefined) throw new Error(`No date ${String(index)}`);
  return date;
};

const view = (overrides: Partial<EffectsView> = {}): EffectsView => ({
  id: id(0),
  uid: 'u0',
  icsUid: 'u0',
  icsSequence: 0,
  version: 1,
  status: 'CONFIRMED',
  start: at(DATES[0] ?? ''),
  end: at(DATES[0] ?? '') + 1_800_000,
  createdAt: 0,
  title: 'Weekly sync',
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
  ownerChannels: DEFAULT_NOTIFICATION_CHANNELS,
  eventSlug: 'sync',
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
    {
      id: 'a2',
      name: 'Kim',
      email: 'kim@example.com',
      isGuest: true,
      noShow: false,
      timeZone: null,
    },
  ],
  answers: [],
  rootBookingId: id(0),
  hasDestination: true,
  calendarFailed: false,
  feedback: { mode: 'BUILTIN', url: null },
  coHosts: [],
  occurrenceIndex: 0,
  series: series(),
  eventTypeId: '22222222-2222-4222-8222-222222222222',
  waitlistEnabled: false,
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
});

const outbox = (type: string, payload: object): OutboxRow => ({
  id: '22222222-2222-4222-8222-222222222222',
  type,
  aggregateId: id(0),
  payload: { bookingId: id(0), hostId: HOST, version: 1, ...payload },
});

describe('the series calendar event', () => {
  it('is one event at the first date, in the series zone, with the rule', () => {
    const snapshot = seriesSnapshotOf(view(), series());

    expect(snapshot).toMatchObject({ bookingId: id(0), seriesId: SERIES_ID, version: 1 });
    expect(snapshot.event).toMatchObject({
      start: at('2026-10-05'),
      timeZone: 'Europe/Berlin',
      recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=3'],
      conference: 'google_meet',
    });
  });

  it('leaves out cancelled and moved dates, and ends at UNTIL once cut short', () => {
    const snapshot = seriesSnapshotOf(
      view(),
      series({
        version: 4,
        until: at('2026-10-12'),
        dates: [
          { ...dateAt(0), moved: true, holderStart: 1 },
          dateAt(1),
          { ...dateAt(2), holderStatus: 'CANCELLED' },
        ],
      }),
    );

    expect(snapshot.version).toBe(4);
    expect(snapshot.event.recurrence).toEqual([
      'RRULE:FREQ=WEEKLY;INTERVAL=1;UNTIL=20261012T100000Z',
      'EXDATE;TZID=Europe/Berlin:20261005T120000',
      'EXDATE;TZID=Europe/Berlin:20261019T120000',
    ]);
  });
});

describe('fan-out of a series', () => {
  it('booked: one event, one confirmation per person listing the dates, reminders per date', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.series-created', {
        seriesId: SERIES_ID,
        bookingIds: IDS,
        links: { manage: 'm', ics: 'i' },
      }),
      view(),
      recorded,
    );

    expect(recorded.upsertCalendar).toHaveBeenCalledTimes(1);
    expect(recorded.upsertCalendar).toHaveBeenCalledWith(
      expect.objectContaining({ seriesId: SERIES_ID }),
    );
    const emails = recorded.email.mock.calls.map(([payload]) => payload) as unknown as {
      audience: string;
      kind: string;
      seriesBookingIds?: string[];
      links?: unknown;
    }[];
    expect(emails.map((email) => email.audience)).toEqual(['invitee', 'owner', 'guest']);
    expect(emails.every((email) => email.kind === 'confirmation')).toBe(true);
    expect(emails.every((email) => email.seriesBookingIds?.length === 3)).toBe(true);
    expect(emails[0]?.links).toEqual({ manage: 'm', ics: 'i' });
    expect(recorded.reminders.mock.calls.map(([effect]) => effect)).toEqual(
      IDS.map((bookingId) => ({ action: 'schedule', bookingId })),
    );
    expect(recorded.push).toHaveBeenCalledTimes(1);
  });

  it('one date cancelled: the series event is rewritten, nothing of its own is cancelled', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.cancelled', { bookingId: id(1), version: 2, cancelledBy: 'invitee' }),
      view({
        id: id(1),
        occurrenceIndex: 1,
        status: 'CANCELLED',
        series: series({
          version: 2,
          dates: [
            ...series().dates.slice(0, 1),
            { ...dateAt(1), holderStatus: 'CANCELLED' },
            dateAt(2),
          ],
        }),
      }),
      recorded,
    );

    expect(recorded.cancelCalendar).not.toHaveBeenCalled();
    expect(recorded.upsertCalendar).toHaveBeenCalledTimes(1);
    expect(recorded.reminders).toHaveBeenCalledWith({ action: 'cancel', bookingId: id(1) });
  });

  it('the last live date cancelled: the series event is cancelled', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.cancelled', { version: 2, cancelledBy: 'owner' }),
      view({ status: 'CANCELLED', series: series({ status: 'CANCELLED', version: 3 }) }),
      recorded,
    );

    expect(recorded.upsertCalendar).not.toHaveBeenCalled();
    expect(recorded.cancelCalendar).toHaveBeenCalledWith({
      bookingId: id(0),
      seriesId: SERIES_ID,
      version: 3,
      userId: HOST,
    });
  });

  it('a date rescheduled: its own event at the new time, and the series leaves its date out', async () => {
    const recorded = sinks();
    const detached = 'de1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';

    await fanOut(
      outbox('booking.rescheduled', { bookingId: detached, previousBookingId: id(0) }),
      view({
        id: detached,
        rootBookingId: detached,
        occurrenceIndex: null,
        series: series({ version: 2 }),
      }),
      recorded,
    );

    const writes = recorded.upsertCalendar.mock.calls.map(([snapshot]) => snapshot) as unknown as {
      bookingId: string;
      seriesId?: string;
    }[];
    expect(writes.map((write) => [write.bookingId, write.seriesId])).toEqual([
      [id(0), SERIES_ID],
      [detached, undefined],
    ]);
  });

  it('all future cancelled: one email listing the dates, each date’s reminders and moved event go', async () => {
    const recorded = sinks();
    const detached = view({ id: id(2), rootBookingId: id(2), occurrenceIndex: null, version: 2 });
    const load = vi.fn((bookingId: string) =>
      Promise.resolve(bookingId === id(2) ? detached : null),
    );

    await fanOut(
      outbox('booking.series-cancelled', {
        bookingId: id(1),
        version: 2,
        seriesId: SERIES_ID,
        bookingIds: [id(1), id(2)],
        cancelledBy: 'invitee',
      }),
      view({
        id: id(1),
        occurrenceIndex: 1,
        series: series({ until: at('2026-10-05'), version: 3 }),
      }),
      recorded,
      load,
    );

    expect(recorded.upsertCalendar).toHaveBeenCalledTimes(1);
    expect(recorded.cancelCalendar).toHaveBeenCalledWith({
      bookingId: id(2),
      version: 2,
      userId: HOST,
    });
    const emails = recorded.email.mock.calls.map(([payload]) => payload) as unknown as {
      kind: string;
      seriesBookingIds?: string[];
    }[];
    expect(emails).toHaveLength(3);
    expect(emails.every((email) => email.kind === 'cancelled')).toBe(true);
    expect(emails[0]?.seriesBookingIds).toEqual([id(1), id(2)]);
    expect(recorded.reminders.mock.calls.map(([effect]) => effect)).toEqual([
      { action: 'cancel', bookingId: id(1) },
      { action: 'cancel', bookingId: id(2) },
    ]);
  });

  it('writes nothing to a calendar without a destination', async () => {
    const recorded = sinks();

    await fanOut(
      outbox('booking.series-created', { seriesId: SERIES_ID, bookingIds: IDS }),
      view({ hasDestination: false }),
      recorded,
    );

    expect(recorded.upsertCalendar).not.toHaveBeenCalled();
    expect(recorded.email).toHaveBeenCalled();
  });
});
