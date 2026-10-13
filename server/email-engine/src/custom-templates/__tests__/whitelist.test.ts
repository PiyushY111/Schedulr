import { describe, expect, it } from 'vitest';

import { answerKey, lookupVariable, NOTIFICATION_TRIGGERS, variablesFor } from '../whitelist';

describe('trigger whitelist', () => {
  it('gives every trigger the common variables', () => {
    for (const trigger of NOTIFICATION_TRIGGERS) {
      const names = variablesFor(trigger).map((variable) => variable.name);
      expect(names).toEqual(
        expect.arrayContaining(['invitee.name', 'owner.name', 'event.title', 'booking.manage_url']),
      );
    }
  });

  it('keeps trigger-specific variables to their trigger', () => {
    expect(lookupVariable('BOOKING_CANCELLED', 'booking.cancel_reason')).not.toBeNull();
    expect(lookupVariable('FOLLOW_UP', 'booking.cancel_reason')).toBeNull();
    expect(lookupVariable('FOLLOW_UP', 'booking.feedback_url')?.kind).toBe('url');
    expect(lookupVariable('RESCHEDULE_REQUESTED', 'owner.message')?.kind).toBe('text');
    expect(lookupVariable('BOOKING_CONFIRMED', 'owner.password')).toBeNull();
  });

  it('allows booking.answers.<key> only where answers are listed', () => {
    expect(lookupVariable('BOOKING_CONFIRMED', 'booking.answers.company')).toEqual({
      name: 'booking.answers.company',
      kind: 'text',
      description: 'The answer to a booking question',
    });
    expect(lookupVariable('REMINDER', 'booking.answers.company')).toBeNull();
    expect(lookupVariable('BOOKING_CONFIRMED', 'booking.answers')).toBeNull();
    expect(lookupVariable('BOOKING_CONFIRMED', 'booking.answers.a.b')).toBeNull();
  });

  it('marks links as url kind (the only kind allowed in a link target)', () => {
    const kinds = Object.fromEntries(
      variablesFor('BOOKING_CANCELLED').map((variable) => [variable.name, variable.kind]),
    );

    expect(kinds['booking.meeting_url']).toBe('url');
    expect(kinds['booking.rebook_url']).toBe('url');
    expect(kinds['booking.date']).toBe('datetime');
    expect(kinds['invitee.name']).toBe('text');
  });

  it('derives a question key from its label', () => {
    expect(answerKey('Company name')).toBe('company_name');
    expect(answerKey('  What’s your role? ')).toBe('what_s_your_role');
    expect(answerKey('Phone #2')).toBe('phone_2');
  });
});
