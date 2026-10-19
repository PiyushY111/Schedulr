import { describe, expect, it } from 'vitest';

import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import type { EffectsView } from '../../processors/booking-effects/repository';
import { calendarFor } from '../../processors/booking-email';
import { bookingEmailInput, viewForAttendee } from '../booking-email';

const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const view: EffectsView = {
  id: BOOKING,
  uid: 'uid-1',
  icsUid: 'uid-1',
  icsSequence: 2,
  version: 3,
  status: 'CONFIRMED',
  start: Date.UTC(2026, 9, 6, 9),
  end: Date.UTC(2026, 9, 6, 10),
  createdAt: 0,
  title: 'Intro',
  hostId: 'host-1',
  hostName: 'Jane',
  hostEmail: 'jane@example.com',
  hostTimeZone: 'UTC',
  inviteeTimeZone: 'UTC',
  location: { location: null, inviteePhone: null },
  meetingUrl: null,
  cancelReason: null,
  cancelledBy: 'owner',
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
      id: 'att-1',
      name: 'Sam Lee',
      email: 'sam@example.com',
      isGuest: false,
      noShow: false,
      timeZone: null,
    },
  ],
  answers: [{ labelSnapshot: 'Company', value: 'Acme', attendeeId: null }],
  rootBookingId: BOOKING,
  hasDestination: false,
  calendarFailed: false,
  feedback: { mode: 'BUILTIN', url: null },
  coHosts: [],
  occurrenceIndex: null,
  series: null,
  eventTypeId: '22222222-2222-4222-8222-222222222222',
  waitlistEnabled: false,
};
const settings = { webUrl: 'https://app.test', senderName: 'Schedulr' };
const calendar = { method: 'REQUEST' as const, ics: 'BEGIN:VCALENDAR' };
const payload = {
  bookingId: BOOKING,
  version: 3,
  audience: 'invitee' as const,
  to: 'sam@example.com',
};

describe('bookingEmailInput (Phase 10 kinds)', () => {
  it('a reschedule request links to the event page with the request token and the note', () => {
    const input = bookingEmailInput({
      payload: { ...payload, kind: 'reschedule-requested', message: 'Sorry!' },
      view: { ...view, status: 'CANCELLED' },
      manageUrl: null,
      rescheduleToken: 'req-token',
      calendar: { method: 'CANCEL', ics: 'BEGIN:VCALENDAR' },
      settings,
    });

    expect(input).toMatchObject({
      template: 'booking.reschedule-requested',
      category: 'TRANSACTIONAL',
      dedupeKey: `booking:${BOOKING}:reschedule-requested:invitee`,
      data: {
        rescheduleUrl: 'https://app.test/jane/intro?rescheduleRequest=req-token',
        ownerMessage: 'Sorry!',
      },
      calendar: { method: 'CANCEL' },
    });
  });

  it('details-updated is the reschedule email flagged locationOnly, deduped per sequence', () => {
    const input = bookingEmailInput({
      payload: { ...payload, kind: 'details-updated' },
      view,
      manageUrl: null,
      rescheduleToken: null,
      calendar,
      settings,
    });

    expect(input).toMatchObject({
      template: 'booking.rescheduled',
      dedupeKey: `booking:${BOOKING}:details:2:invitee`,
      data: { locationOnly: true, audience: 'invitee' },
    });
  });

  it('a resend gets its own dedupe key per resend', () => {
    const input = (resend: number) =>
      bookingEmailInput({
        payload: { ...payload, kind: 'confirmation', resend },
        view,
        manageUrl: 'https://app.test/manage/fresh',
        rescheduleToken: null,
        calendar,
        settings,
      });

    expect(input(1).dedupeKey).toBe(`resend:${BOOKING}:invitee:1`);
    expect(input(2).dedupeKey).toBe(`resend:${BOOKING}:invitee:2`);
    expect(input(1).data).toMatchObject({
      manageUrl: 'https://app.test/manage/fresh',
      answers: [{ label: 'Company', value: 'Acme' }],
    });
  });
});

describe('group sessions (Phase 12)', () => {
  const ann = {
    id: '44444444-4444-4444-8444-444444444444',
    name: 'Ann Lee',
    email: 'ann@example.com',
    isGuest: false,
    noShow: false,
    timeZone: 'Asia/Kolkata',
  };
  const bob = {
    ...ann,
    id: '55555555-5555-4555-8555-555555555555',
    name: 'Bob Ray',
    email: 'bob@example.com',
    timeZone: null,
  };
  const group: EffectsView = {
    ...view,
    seatLimit: 10,
    seatsTaken: 1,
    attendees: [bob],
    departed: [ann],
    answers: [
      { labelSnapshot: 'Company', value: 'Acme', attendeeId: ann.id },
      { labelSnapshot: 'Company', value: 'Bobco', attendeeId: bob.id },
    ],
  };

  it('viewForAttendee shows only them, their answers and zone; a seat they left reads cancelled', () => {
    const mine = viewForAttendee(group, ann.id, { ownStatus: true });

    expect(mine.attendees.map((a) => a.name)).toEqual(['Ann Lee']);
    expect(mine.answers.map((a) => a.value)).toEqual(['Acme']);
    expect(mine.inviteeTimeZone).toBe('Asia/Kolkata');
    expect(mine.status).toBe('CANCELLED');
  });

  it('viewForAttendee keeps the session’s status for the owner’s email about them', () => {
    expect(viewForAttendee(group, ann.id, { ownStatus: false }).status).toBe('CONFIRMED');
  });

  it('dedupes each attendee’s email apart, and the owner’s email about each of them', () => {
    const base = { bookingId: BOOKING, version: 3, kind: 'confirmation' as const };
    const dedupeOf = (extra: object) =>
      bookingEmailInput({
        payload: { ...base, to: 'x@example.com', audience: 'attendee', ...extra },
        view: group,
        manageUrl: null,
        rescheduleToken: null,
        calendar,
        settings,
      }).dedupeKey;

    expect(dedupeOf({ attendeeId: ann.id })).toBe(
      `booking:${BOOKING}:confirmed:attendee:${ann.id}`,
    );
    expect(dedupeOf({ attendeeId: bob.id })).not.toBe(dedupeOf({ attendeeId: ann.id }));
    expect(dedupeOf({ audience: 'owner', attendeeId: ann.id })).toBe(
      `booking:${BOOKING}:confirmed:owner:${ann.id}`,
    );
  });

  it('dedupes a move by the session version (its sequence stays put)', () => {
    const input = bookingEmailInput({
      payload: { ...payload, kind: 'rescheduled', audience: 'attendee', attendeeId: ann.id },
      view: group,
      manageUrl: null,
      rescheduleToken: null,
      calendar,
      settings,
    });

    expect(input.dedupeKey).toBe(`booking:${BOOKING}:rescheduled:3:attendee:${ann.id}`);
  });
});

describe('requests (Phase 12 M2)', () => {
  const pendingView: EffectsView = {
    ...view,
    status: 'PENDING',
    approvalExpiresAt: view.start - 3_600_000,
  };
  const input = (
    kind: 'request-received' | 'approval-requested' | 'request-declined',
    extra = {},
  ) =>
    bookingEmailInput({
      payload: { ...payload, kind, ...extra },
      view: pendingView,
      manageUrl: 'https://app.test/manage/t',
      decisionUrls: { approveUrl: 'https://app.test/a/yes', declineUrl: 'https://app.test/a/no' },
      rescheduleToken: null,
      calendar,
      settings,
    });

  it('carry no calendar invite (a request is not a meeting yet)', () => {
    for (const kind of ['request-received', 'approval-requested', 'request-declined'] as const)
      expect(input(kind).calendar).toBeUndefined();
  });

  it('ask the owner with both one-click links and the expiry', () => {
    expect(input('approval-requested', { audience: 'owner' })).toMatchObject({
      template: 'booking.approval-requested',
      dedupeKey: `booking:${BOOKING}:approval-requested:owner`,
      data: {
        approveUrl: 'https://app.test/a/yes',
        declineUrl: 'https://app.test/a/no',
        expiresAt: '2026-10-06T08:00:00Z',
      },
    });
  });

  it('tell the invitee about an expiry, with a way to ask again', () => {
    expect(input('request-declined', { expired: true })).toMatchObject({
      template: 'booking.request-declined',
      data: { expired: true, rebookUrl: 'https://app.test/jane/intro' },
    });
  });
});

describe('bookingEmailInput (Phase 13)', () => {
  const input = (overrides: Partial<Parameters<typeof bookingEmailInput>[0]['payload']>) =>
    bookingEmailInput({
      payload: { ...payload, kind: 'confirmation', audience: 'owner', ...overrides },
      view,
      manageUrl: null,
      rescheduleToken: null,
      calendar,
      settings,
    });

  it('gives a collective co-host their own dedupe key (never the organizer copy)', () => {
    const organizer = input({ to: 'jane@example.com' });
    const coHost = input({
      to: 'kim@example.com',
      hostUserId: '33333333-3333-4333-8333-333333333333',
    });

    expect(organizer.dedupeKey).toBe(`booking:${BOOKING}:confirmed:owner`);
    expect(coHost.dedupeKey).toBe(
      `booking:${BOOKING}:confirmed:owner:h33333333-3333-4333-8333-333333333333`,
    );
  });

  it('a reassignment: the new host gets the confirmation, the old host "moved to"', () => {
    const toNew = input({ kind: 'reassigned', to: 'jane@example.com' });
    const toOld = input({
      kind: 'reassigned',
      to: 'old@example.com',
      previousHostName: 'Old Host',
    });

    expect(toNew).toMatchObject({
      template: 'booking.confirmed.owner',
      dedupeKey: `booking:${BOOKING}:reassigned:${String(view.icsSequence)}:owner:jane@example.com`,
    });
    expect(toOld).toMatchObject({
      template: 'booking.host-changed',
      to: { email: 'old@example.com' },
      calendar: undefined,
      data: { hostName: 'Jane', previousHostName: 'Old Host', audience: 'owner' },
    });
    expect(toOld.dedupeKey).not.toBe(toNew.dedupeKey);
  });
});

describe('series emails (Phase 13 M5)', () => {
  const SERIES = '5e1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
  const OTHER = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c11';
  const LATER = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c12';
  const at = (iso: string) => Date.parse(iso);
  const date = (index: number, holderId: string, iso: string, extra = {}) => ({
    index,
    ruleStart: at(iso),
    ruleEnd: at(iso) + 1_800_000,
    holderId,
    holderStart: at(iso),
    holderEnd: at(iso) + 1_800_000,
    holderStatus: 'CONFIRMED' as const,
    moved: false,
    ...extra,
  });
  const inSeries: EffectsView = {
    ...view,
    occurrenceIndex: 0,
    series: {
      id: SERIES,
      freq: 'WEEKLY',
      count: 3,
      timeZone: 'Europe/Berlin',
      status: 'ACTIVE',
      until: null,
      icsUid: 'series-ics',
      icsSequence: 2,
      version: 3,
      meetingUrl: null,
      anchorBookingId: BOOKING,
      dates: [
        date(0, BOOKING, '2026-10-05T10:00:00Z'),
        date(1, OTHER, '2026-10-12T10:00:00Z', { holderStatus: 'CANCELLED' }),
        date(2, LATER, '2026-10-20T15:00:00Z', {
          moved: true,
          ruleStart: at('2026-10-19T10:00:00Z'),
        }),
      ],
    },
  };

  it('a booked series’ confirmation lists the dates it is about, where each is now', () => {
    const input = bookingEmailInput({
      payload: { ...payload, kind: 'confirmation', seriesBookingIds: [BOOKING, LATER] },
      view: inSeries,
      manageUrl: null,
      rescheduleToken: null,
      calendar,
      settings,
    });

    expect(input.data).toMatchObject({
      series: {
        frequency: 'WEEKLY',
        occurrences: [
          { startUtc: '2026-10-05T10:00:00Z', endUtc: '2026-10-05T10:30:00Z' },
          { startUtc: '2026-10-20T15:00:00Z', endUtc: '2026-10-20T15:30:00Z' },
        ],
      },
    });
  });

  it('a one-date email lists nothing', () => {
    const input = bookingEmailInput({
      payload: { ...payload, kind: 'cancelled' },
      view: inSeries,
      manageUrl: null,
      rescheduleToken: null,
      calendar,
      settings,
    });

    expect(input.data).not.toHaveProperty('series');
  });

  it('invites to the whole series: its rule, its cancelled and moved dates', () => {
    const invite = calendarFor(
      {
        clock: { now: () => 0 },
        settings: {
          webUrl: 'https://app.test',
          apiUrl: 'https://api.test',
          organizerEmail: 'no-reply@scheduler.test',
          senderName: 'Schedulr',
        },
      },
      inSeries,
      null,
    );

    expect(invite.method).toBe('REQUEST');
    expect(invite.ics).toContain('UID:series-ics@api.test');
    expect(invite.ics).toContain('SEQUENCE:2');
    expect(invite.ics).toContain('RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=3');
    expect(invite.ics).toContain('EXDATE;TZID=Europe/Berlin:20261012T120000');
    expect(invite.ics).toContain('RECURRENCE-ID;TZID=Europe/Berlin:20261019T120000');
  });
});
