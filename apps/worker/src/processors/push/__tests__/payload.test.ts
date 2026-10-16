import { describe, expect, it } from 'vitest';

import { bookingPushPayload, MAX_PUSH_BYTES, testPushPayload, topicOf } from '../payload';

const booking = {
  uid: 'bk_123',
  title: 'Intro call',
  start: Date.UTC(2026, 9, 6, 4, 30),
  end: Date.UTC(2026, 9, 6, 5, 0),
  inviteeName: 'Sam Lee',
};
const reader = { timeZone: 'Asia/Kolkata', timeFormat: 'H24' as const };

const bytes = (payload: object) => new TextEncoder().encode(JSON.stringify(payload)).length;

describe('bookingPushPayload', () => {
  it('says what happened with the invitee’s name and the time in the owner’s zone, nothing more', () => {
    expect(bookingPushPayload('created', booking, reader)).toEqual({
      title: 'New booking: Sam Lee',
      body: 'Intro call · Tue, 6 Oct, 10:00–10:30',
      url: '/app/bookings?booking=bk_123',
      tag: 'booking-bk_123',
    });
    expect(bookingPushPayload('rescheduled', booking, reader).title).toBe('Rescheduled: Sam Lee');
    expect(bookingPushPayload('cancelled', booking, reader).title).toBe('Cancelled: Sam Lee');
  });

  it('honours the owner’s 12-hour clock', () => {
    expect(bookingPushPayload('created', booking, { ...reader, timeFormat: 'H12' }).body).toBe(
      'Intro call · Tue, 6 Oct, 10:00 AM–10:30 AM',
    );
  });

  it('stays under 3 KB by shortening the text', () => {
    const long = { ...booking, title: 'x'.repeat(5000), inviteeName: 'y'.repeat(5000) };

    const payload = bookingPushPayload('created', long, reader);

    expect(bytes(payload)).toBeLessThanOrEqual(MAX_PUSH_BYTES);
    expect(payload.body.endsWith('…')).toBe(true);
    expect(payload.url).toBe('/app/bookings?booking=bk_123');
  });
});

describe('testPushPayload / topicOf', () => {
  it('is a fixed test message pointing at the settings page', () => {
    expect(testPushPayload()).toEqual({
      title: 'Test notification',
      body: 'Browser notifications are on.',
      url: '/app/settings/notifications',
      tag: 'test',
    });
  });

  it('makes a 32-character base64url topic from a UUID (RFC 8030 limit)', () => {
    expect(topicOf('0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90')).toBe(
      '0b8f3c3e7a524f6e9a1d2f6c1d5e8a90',
    );
  });
});
