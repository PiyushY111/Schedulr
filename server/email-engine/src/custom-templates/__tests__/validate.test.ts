import { describe, expect, it } from 'vitest';

import { validateTemplate } from '../validate';

describe('validateTemplate', () => {
  it('accepts a template that only uses its trigger’s variables', () => {
    expect(
      validateTemplate({
        trigger: 'FOLLOW_UP',
        subject: 'How was {{ event.title }}?',
        body: 'Thanks {{ invitee.first_name }}! [Rate it]({{ booking.feedback_url }})',
      }),
    ).toEqual([]);
  });

  it('rejects variables outside the trigger’s whitelist, with their position', () => {
    const issues = validateTemplate({
      trigger: 'FOLLOW_UP',
      subject: 'Hi',
      body: 'Hello\n  {{ owner.password }} and {{booking.cancel_reason}}',
    });

    expect(issues).toEqual([
      {
        field: 'body',
        code: 'unknown_variable',
        message: 'owner.password is not available in this email',
        line: 2,
        column: 3,
      },
      {
        field: 'body',
        code: 'unknown_variable',
        message: 'booking.cancel_reason is not available in this email',
        line: 2,
        column: 28,
      },
    ]);
  });

  it('checks the subject too', () => {
    expect(
      validateTemplate({ trigger: 'REMINDER', subject: '{{ booking.rebook_url }}', body: 'x' }),
    ).toEqual([
      expect.objectContaining({ field: 'subject', code: 'unknown_variable', line: 1, column: 1 }),
    ]);
  });

  it('reports malformed tokens', () => {
    expect(validateTemplate({ trigger: 'REMINDER', subject: 's', body: 'a {{ b c }}' })).toEqual([
      {
        field: 'body',
        code: 'malformed_token',
        message: 'Variable names use letters, digits, _ and .',
        line: 1,
        column: 3,
      },
    ]);
  });

  it('allows only url variables as a link target', () => {
    const bad = validateTemplate({
      trigger: 'BOOKING_CONFIRMED',
      subject: 's',
      body: '[Join]({{ invitee.name }})',
    });
    const good = validateTemplate({
      trigger: 'BOOKING_CONFIRMED',
      subject: 's',
      body: '[Join]({{ booking.meeting_url }})',
    });

    expect(bad).toEqual([
      {
        field: 'body',
        code: 'non_url_link_variable',
        message: 'invitee.name is not a link; use a URL variable or an https address',
        line: 1,
        column: 8,
      },
    ]);
    expect(good).toEqual([]);
  });

  it.each([
    ['[x](javascript:alert(1))'],
    ['[x](data:text/html,hi)'],
    ['[x](http://example.test)'],
    ['[x](//example.test)'],
    ['[x](https://example.test/{{ booking.meeting_url }})'],
    ['[x]()'],
  ])('rejects the link target in %s', (body) => {
    expect(validateTemplate({ trigger: 'BOOKING_CONFIRMED', subject: 's', body })).toEqual([
      expect.objectContaining({ field: 'body', code: 'unsafe_link', line: 1, column: 5 }),
    ]);
  });

  it('accepts a literal https link', () => {
    expect(
      validateTemplate({
        trigger: 'REMINDER',
        subject: 's',
        body: '[FAQ](https://example.test/faq)',
      }),
    ).toEqual([]);
  });

  it('limits subject and body length and requires both', () => {
    const codes = (subject: string, body: string) =>
      validateTemplate({ trigger: 'REMINDER', subject, body }).map((issue) => issue.code);

    expect(codes('x'.repeat(201), 'ok')).toEqual(['subject_too_long']);
    expect(codes('ok', 'x'.repeat(20_001))).toEqual(['body_too_long']);
    expect(codes('  ', 'ok')).toEqual(['subject_empty']);
    expect(codes('ok', '\n \n')).toEqual(['body_empty']);
  });

  it('checks answer keys against the event’s questions when given', () => {
    const template = {
      trigger: 'BOOKING_CONFIRMED' as const,
      subject: 's',
      body: 'Company: {{ booking.answers.company }}',
    };

    expect(validateTemplate(template, { answerKeys: ['role'] })).toEqual([
      expect.objectContaining({ code: 'unknown_variable', line: 1, column: 10 }),
    ]);
    expect(validateTemplate(template, { answerKeys: ['company'] })).toEqual([]);
    expect(validateTemplate(template)).toEqual([]);
  });
});
