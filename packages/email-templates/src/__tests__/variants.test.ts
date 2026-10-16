import { describe, expect, it } from 'vitest';

import { fixtures } from '../fixtures';
import { renderTemplate } from '../render';

const meeting = fixtures['booking.confirmed.invitee'];
const ownerPart = {
  audience: 'owner',
  bookingUrl: 'https://scheduler.example.com/bookings/1',
  inviteeEmail: 'sam.lee@example.com',
} as const;
const { manageUrl: _manage, icsUrl: _ics, ...base } = meeting;

describe('audience variants', () => {
  it('a reschedule for the owner links to the booking', async () => {
    const { subject, text } = await renderTemplate('booking.rescheduled', {
      ...base,
      ...ownerPart,
      previousStartUtc: '2026-10-05T04:30:00Z',
      previousEndUtc: '2026-10-05T05:00:00Z',
    });

    expect(subject).toBe('Rescheduled: 30-minute intro with Sam Lee');
    expect(text).toContain('Sam Lee (sam.lee@example.com) moved 30-minute intro');
    expect(text).toContain(ownerPart.bookingUrl);
  });

  it('a cancellation for the owner, by the invitee, without a reason', async () => {
    const { subject, text } = await renderTemplate('booking.cancelled', {
      ...base,
      ...ownerPart,
      cancelledBy: 'invitee',
      cancelReason: '',
    });

    expect(subject).toBe('Cancelled: 30-minute intro with Sam Lee');
    expect(text).toContain('was cancelled by Sam Lee');
    expect(text).not.toContain('Reason:');
    expect(text).toContain(ownerPart.bookingUrl);
  });

  it('an invitee cancellation without a rebook link has no button', async () => {
    const { text } = await renderTemplate('booking.cancelled', {
      ...base,
      audience: 'invitee',
      cancelledBy: 'invitee',
    });

    expect(text).not.toContain('Book another time');
  });

  it('a reminder for the invitee links to manage', async () => {
    const { text } = await renderTemplate('booking.reminder', {
      ...base,
      audience: 'invitee',
      manageUrl: meeting.manageUrl,
      relative: 'in 24 hours',
      unsubscribeUrl: 'https://api.scheduler.example.com/email/unsubscribe/t',
    });

    expect(text).toContain('with Asha Rao starts in 24 hours');
    expect(text).toContain(meeting.manageUrl);
  });
});

describe('optional content', () => {
  it('renders a plain location, a bare video link and no location', async () => {
    const place = await renderTemplate('booking.confirmed.invitee', {
      ...meeting,
      location: { text: 'Office, 2nd floor', url: null },
    });
    const bare = await renderTemplate('booking.confirmed.invitee', {
      ...meeting,
      location: { text: 'https://zoom.us/j/1', url: 'https://zoom.us/j/1' },
    });
    const none = await renderTemplate('booking.confirmed.invitee', { ...meeting, location: null });

    expect(place.text).toContain('Office, 2nd floor');
    expect(bare.text).toContain('Video call: Join the call https://zoom.us/j/1');
    expect(none.text).toContain('No location given.');
  });

  it('leaves out the calendar link, description and answers when absent', async () => {
    const { description: _d, ...noDescription } = meeting;
    const invitee = await renderTemplate('booking.confirmed.invitee', {
      ...noDescription,
      icsUrl: undefined,
    });
    const owner = await renderTemplate('booking.confirmed.owner', {
      ...fixtures['booking.confirmed.owner'],
      answers: [{ label: 'Notes', value: '' }],
    });
    const ownerNoAnswers = await renderTemplate('booking.confirmed.owner', {
      ...fixtures['booking.confirmed.owner'],
      answers: [],
    });

    expect(invitee.text).not.toContain('Download the calendar file');
    expect(invitee.text).not.toContain('About');
    expect(owner.text).toMatch(/Notes\n—/);
    expect(ownerNoAnswers.text).not.toContain('What should we talk about?');
  });

  it('shows the host avatar as an https image with alt text', async () => {
    const { html } = await renderTemplate('booking.confirmed.invitee', {
      ...meeting,
      hostAvatarUrl: 'https://schedulr.example.com/api/v1/public/avatars/u/a.webp',
    });

    expect(html).toMatch(/<img[^>]+alt="Asha Rao"[^>]+src="https:\/\/schedulr\.example\.com/);
  });

  it('uses a 12-hour clock when asked', async () => {
    const { text } = await renderTemplate('booking.confirmed.invitee', {
      ...meeting,
      timeFormat: 'H12',
    });

    expect(text).toContain('10:00 AM–10:30 AM');
  });

  it('describes a non-hour link lifetime in minutes', async () => {
    const { text } = await renderTemplate('account.reset-password', {
      ...fixtures['account.reset-password'],
      expiresInMinutes: 30,
    });

    expect(text).toContain('expires in 30 minutes');
  });
});

describe('guests', () => {
  it('get the invitee confirmation and reminder without a manage link', async () => {
    const { manageUrl: _m, ...guestConfirmation } = fixtures['booking.confirmed.invitee'];
    const confirmation = await renderTemplate('booking.confirmed.invitee', guestConfirmation);
    const reminder = await renderTemplate('booking.reminder', {
      ...base,
      audience: 'invitee',
      relative: 'in 1 hour',
      unsubscribeUrl: 'https://api.scheduler.example.com/email/unsubscribe/t',
    });
    const rescheduled = await renderTemplate('booking.rescheduled', {
      ...base,
      audience: 'invitee',
      previousStartUtc: '2026-10-05T04:30:00Z',
      previousEndUtc: '2026-10-05T05:00:00Z',
    });

    for (const { text } of [confirmation, reminder, rescheduled]) {
      expect(text).not.toContain('Reschedule or cancel');
    }
  });
});

describe('pending video link', () => {
  it('is announced when the location is known but its link is not ready', async () => {
    const { text } = await renderTemplate('booking.confirmed.invitee', {
      ...fixtures['booking.confirmed.invitee'],
      location: { text: 'Google Meet', url: null },
      linkPending: true,
    });

    expect(text).toContain('Google Meet. The video link will follow');
  });
});
