import { describe, expect, it } from 'vitest';

import { bookingPreviewVars } from '../email-vars';

const facts = {
  inviteeName: 'Sam Lee',
  inviteeEmail: 'sam.lee@example.com',
  hostName: 'Asha Rao',
  eventTitle: 'Intro',
  startUtc: '2026-10-06T04:30:00Z',
  endUtc: '2026-10-06T05:15:00Z',
  recipientTimeZone: 'Asia/Kolkata',
  timeFormat: 'H24' as const,
  location: { text: 'Zoom', url: 'https://zoom.example.test/j/1' },
  manageUrl: 'https://app.example.test/app/bookings?booking=abc',
  rebookUrl: 'https://app.example.test/asha/intro',
  cancelReason: 'Conflict',
  previous: { startUtc: '2026-10-05T04:30:00Z', endUtc: '2026-10-05T05:15:00Z' },
  answers: [{ label: 'Company', value: 'Acme' }],
};

describe('bookingPreviewVars', () => {
  it('uses the booking’s real values, formatted for the reader', () => {
    expect(bookingPreviewVars('BOOKING_RESCHEDULED', facts)).toMatchObject({
      'invitee.name': 'Sam Lee',
      'invitee.first_name': 'Sam',
      'event.duration': '45 minutes',
      'booking.date': 'Tue, 6 Oct 2026',
      'booking.time': '10:00–10:45',
      'booking.location': 'Zoom',
      'booking.meeting_url': 'https://zoom.example.test/j/1',
      'booking.previous_date': 'Mon, 5 Oct 2026',
      'booking.cancel_reason': 'Conflict',
      'booking.answers.company': 'Acme',
    });
  });

  it('keeps sample values for what a stored booking cannot know yet', () => {
    const vars = bookingPreviewVars('FOLLOW_UP', { ...facts, previous: null, cancelReason: null });

    expect(vars['booking.feedback_url']).toMatch(/^https:\/\//);
    expect(vars['booking.starts_in']).toBeUndefined();
    expect(vars['booking.cancel_reason']).toBe('');
    expect(bookingPreviewVars('REMINDER', facts)['booking.starts_in']).toBe('in 1 hour');
  });
});
