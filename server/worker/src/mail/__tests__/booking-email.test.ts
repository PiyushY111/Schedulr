import { describe, expect, it } from 'vitest';

import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import type { EffectsView } from '../../processors/booking-effects/repository';
import { bookingEmailInput } from '../booking-email';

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
  attendees: [{ name: 'Sam Lee', email: 'sam@example.com', isGuest: false, noShow: false }],
  answers: [{ labelSnapshot: 'Company', value: 'Acme' }],
  rootBookingId: BOOKING,
  hasDestination: false,
  calendarFailed: false,
  feedback: { mode: 'BUILTIN', url: null },
};
const settings = { webUrl: 'https://app.test', senderName: 'Scheduler' };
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
