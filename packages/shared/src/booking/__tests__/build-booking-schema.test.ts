import { describe, expect, it } from 'vitest';

import { buildBookingSchema } from '../build-booking-schema';
import type { PublicQuestion, QuestionType } from '../question-types';

let n = 0;
const question = (type: QuestionType, overrides: Partial<PublicQuestion> = {}): PublicQuestion => {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    type,
    label: `Question ${String(n)}`,
    helpText: null,
    options: type === 'SINGLE_SELECT' || type === 'MULTI_SELECT' ? ['Red', 'Blue'] : [],
    required: false,
    ...overrides,
  };
};

const base = { name: 'Sam', email: 'sam@example.com' };
const parse = (
  questions: PublicQuestion[],
  input: object,
  guests = { allowGuests: false, maxGuests: 0 },
) => buildBookingSchema({ questions, ...guests }).safeParse({ ...base, ...input });

describe('buildBookingSchema: each question type', () => {
  it.each([
    ['SHORT_TEXT', 'hello', 'x'.repeat(301)],
    ['LONG_TEXT', 'x'.repeat(5000), 'x'.repeat(5001)],
    ['EMAIL', 'Guest@Example.com', 'not-an-email'],
    ['PHONE', '+44 20 7946 0958', '12345'],
    ['SINGLE_SELECT', 'Red', 'Green'],
    ['MULTI_SELECT', ['Red', 'Blue'], ['Green']],
    ['CHECKBOX', true, 'yes'],
    ['NUMBER', '42', 'forty-two'],
  ] as const)('%s accepts a valid answer and refuses an invalid one', (type, valid, invalid) => {
    const q = question(type);

    expect(parse([q], { answers: { [q.id]: valid } }).success).toBe(true);
    const bad = parse([q], { answers: { [q.id]: invalid } });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path.slice(0, 2)).toEqual(['answers', q.id]);
  });

  it('normalises answers: email lower-cased, phone in E.164, numbers coerced', () => {
    const [mail, phone, count] = [question('EMAIL'), question('PHONE'), question('NUMBER')];

    const result = parse([mail, phone, count], {
      answers: {
        [mail.id]: ' Guest@Example.COM ',
        [phone.id]: '+1 (555) 010-0123',
        [count.id]: '3.5',
      },
    });

    expect(result.data?.answers).toEqual({
      [mail.id]: 'guest@example.com',
      [phone.id]: '+15550100123',
      [count.id]: 3.5,
    });
  });

  it.each(['SHORT_TEXT', 'LONG_TEXT', 'EMAIL', 'PHONE', 'SINGLE_SELECT', 'NUMBER'] as const)(
    'optional %s: a blank input is "not answered"',
    (type) => {
      const q = question(type);

      const result = parse([q], { answers: { [q.id]: '' } });

      expect(result.success).toBe(true);
      expect(result.data?.answers[q.id]).toBeUndefined();
    },
  );

  it.each([
    ['SHORT_TEXT', '   ', 'This question is required'],
    ['NUMBER', '', 'Enter a number'],
    ['MULTI_SELECT', [], 'Choose at least one option'],
    ['CHECKBOX', false, 'Please tick this box'],
  ] as const)('required %s refuses %j', (type, value, message) => {
    const q = question(type, { required: true });

    const result = parse([q], { answers: { [q.id]: value } });

    expect(result.error?.issues[0]).toMatchObject({ path: ['answers', q.id], message });
  });

  it('requires answers to required questions that are left out', () => {
    const q = question('SHORT_TEXT', { required: true });

    expect(parse([q], {}).error?.issues[0]?.path).toEqual(['answers', q.id]);
  });

  it('refuses unknown answer keys and unknown top-level fields', () => {
    const q = question('SHORT_TEXT');

    expect(parse([q], { answers: { 'not-a-question': 'x' } }).success).toBe(false);
    expect(parse([q], { hostId: 'x' }).success).toBe(false);
  });
});

describe('buildBookingSchema: invitee and guests', () => {
  it('lower-cases the invitee email and trims the name', () => {
    expect(parse([], { name: '  Sam  ', email: ' SAM@Example.com ' }).data).toMatchObject({
      name: 'Sam',
      email: 'sam@example.com',
      guests: [],
      answers: {},
    });
  });

  it('refuses any guest when guests are off', () => {
    expect(parse([], { guests: ['ann@example.com'] }).error?.issues[0]?.path).toEqual(['guests']);
  });

  it('enforces the guest limit, duplicates and "you are already invited"', () => {
    const on = { allowGuests: true, maxGuests: 2 };

    expect(parse([], { guests: ['ANN@example.com', 'bo@example.com'] }, on).data?.guests).toEqual([
      'ann@example.com',
      'bo@example.com',
    ]);
    expect(
      parse([], { guests: ['a@x.com', 'b@x.com', 'c@x.com'] }, on).error?.issues[0]?.path,
    ).toEqual(['guests']);
    expect(parse([], { guests: ['a@x.com', 'A@x.com'] }, on).error?.issues[0]).toMatchObject({
      path: ['guests', 1],
      message: 'Duplicate guest email',
    });
    expect(parse([], { guests: ['Sam@example.com'] }, on).error?.issues[0]).toMatchObject({
      path: ['guests', 0],
      message: 'You are already invited',
    });
    expect(parse([], { guests: ['nope'] }, on).error?.issues[0]?.path).toEqual(['guests', 0]);
  });

  it.each([
    [{ name: '' }, ['name']],
    [{ email: 'nope' }, ['email']],
    [{ notes: 'x'.repeat(2001) }, ['notes']],
  ])('refuses %j', (input, path) => {
    expect(parse([], input).error?.issues[0]?.path).toEqual(path);
  });

  it('gives the same answers wherever it is built (web and API use one input)', () => {
    const questions = [
      question('SHORT_TEXT', { required: true }),
      question('MULTI_SELECT'),
      question('CHECKBOX'),
    ];
    const inputs = [
      { answers: { [questions[0]?.id ?? '']: 'hi', [questions[1]?.id ?? '']: ['Red'] } },
      { answers: { [questions[0]?.id ?? '']: '' } },
      { answers: { [questions[0]?.id ?? '']: 'hi', [questions[2]?.id ?? '']: 'true' } },
    ];
    const run = () =>
      inputs.map((input) => {
        const result = parse(questions, input);
        return result.success
          ? { ok: true, data: result.data }
          : { ok: false, paths: result.error.issues.map((issue) => issue.path) };
      });

    expect(run()).toEqual(run());
    expect(run().map((r) => r.ok)).toEqual([true, false, false]);
  });
});
