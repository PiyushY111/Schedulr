import { describe, expect, it } from 'vitest';

import { fixtures } from '@scheduler/email-templates';

import { customizableEmail } from '../email-vars';

describe('customizableEmail', () => {
  it('maps an invitee confirmation to its slot and recipient-zone variables', () => {
    const email = customizableEmail(
      'booking.confirmed.invitee',
      {
        ...fixtures['booking.confirmed.invitee'],
        answers: [{ label: 'Company name', value: 'Acme' }],
      },
      'sam.lee@example.com',
    );

    expect(email).toEqual({
      slot: { trigger: 'BOOKING_CONFIRMED', audience: 'INVITEE' },
      unsubscribeUrl: undefined,
      vars: {
        'invitee.name': 'Sam Lee',
        'invitee.first_name': 'Sam',
        'invitee.email': 'sam.lee@example.com',
        'owner.name': 'Asha Rao',
        'event.title': '30-minute intro',
        'event.duration': '30 minutes',
        'booking.date': 'Tue, 6 Oct 2026',
        'booking.time': '10:00–10:30',
        'booking.timezone': 'India Standard Time',
        'booking.location': 'Google Meet',
        'booking.meeting_url': 'https://meet.google.com/abc-defg-hij',
        'booking.manage_url': fixtures['booking.confirmed.invitee'].manageUrl,
        'booking.answers.company_name': 'Acme',
      },
    });
  });

  it('gives owner emails the invitee’s address and the dashboard link as manage_url', () => {
    const email = customizableEmail(
      'booking.confirmed.owner',
      fixtures['booking.confirmed.owner'],
      'asha@example.com',
    );

    expect(email?.slot).toEqual({ trigger: 'BOOKING_CONFIRMED', audience: 'OWNER' });
    expect(email?.vars).toMatchObject({
      'invitee.email': 'sam.lee@example.com',
      'booking.manage_url': fixtures['booking.confirmed.owner'].bookingUrl,
      'booking.timezone': 'British Summer Time',
      'booking.answers.what_should_we_talk_about': 'Pricing and the rollout plan.',
      'booking.answers.company_size': '11–50',
    });
  });

  it('adds the previous time to a reschedule, in the recipient’s zone', () => {
    const email = customizableEmail(
      'booking.rescheduled',
      fixtures['booking.rescheduled'],
      'sam.lee@example.com',
    );

    expect(email?.slot).toEqual({ trigger: 'BOOKING_RESCHEDULED', audience: 'INVITEE' });
    expect(email?.vars).toMatchObject({
      'booking.previous_date': 'Mon, 5 Oct 2026',
      'booking.previous_time': '10:00–10:30',
    });
  });

  it('adds the reason and rebook link to a cancellation', () => {
    const email = customizableEmail(
      'booking.cancelled',
      fixtures['booking.cancelled'],
      'sam.lee@example.com',
    );

    expect(email?.vars).toMatchObject({
      'booking.cancel_reason': fixtures['booking.cancelled'].cancelReason,
      'booking.rebook_url': fixtures['booking.cancelled'].rebookUrl,
    });
  });

  it('adds the lead time and keeps the unsubscribe link for reminders', () => {
    const email = customizableEmail(
      'booking.reminder',
      fixtures['booking.reminder'],
      'asha@example.com',
    );

    expect(email?.slot).toEqual({ trigger: 'REMINDER', audience: 'OWNER' });
    expect(email?.vars['booking.starts_in']).toBe('in 1 hour');
    expect(email?.unsubscribeUrl).toBe(fixtures['booking.reminder'].unsubscribeUrl);
  });

  it('leaves location variables empty when there is no location', () => {
    const email = customizableEmail(
      'booking.confirmed.invitee',
      { ...fixtures['booking.confirmed.invitee'], location: null },
      'sam.lee@example.com',
    );

    expect(email?.vars['booking.location']).toBe('');
    expect(email?.vars['booking.meeting_url']).toBe('');
  });

  it('maps the follow-up with its feedback and rebook links', () => {
    const data = fixtures['booking.follow-up'];
    const email = customizableEmail('booking.follow-up', data, 'sam.lee@example.com');

    expect(email?.slot).toEqual({ trigger: 'FOLLOW_UP', audience: 'INVITEE' });
    expect(email?.vars).toMatchObject({
      'booking.feedback_url': data.feedbackUrl,
      'booking.rebook_url': data.rebookUrl,
    });
    expect(email?.unsubscribeUrl).toBe(data.unsubscribeUrl);
  });

  it('maps a reschedule request with its link and the owner’s note', () => {
    const data = fixtures['booking.reschedule-requested'];
    const email = customizableEmail('booking.reschedule-requested', data, 'sam.lee@example.com');

    expect(email?.slot).toEqual({ trigger: 'RESCHEDULE_REQUESTED', audience: 'INVITEE' });
    expect(email?.vars).toMatchObject({
      'booking.reschedule_url': data.rescheduleUrl,
      'owner.message': data.ownerMessage,
    });
  });

  it('is null for emails that cannot be customized', () => {
    expect(
      customizableEmail('account.verify-email', fixtures['account.verify-email'], 'a@b.test'),
    ).toBeNull();
    expect(
      customizableEmail('booking.needs-attention', fixtures['booking.needs-attention'], 'a@b.test'),
    ).toBeNull();
  });
});
