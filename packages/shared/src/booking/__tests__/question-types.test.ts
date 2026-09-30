import { describe, expect, it } from 'vitest';

import { parsePrefill } from '../prefill';
import type { PublicQuestion } from '../question-types';
import { questionInputSchema, questionsBodySchema } from '../question-types';

describe('questionInputSchema', () => {
  it('applies defaults and trims', () => {
    expect(questionInputSchema.parse({ type: 'SHORT_TEXT', label: '  Topic  ' })).toEqual({
      type: 'SHORT_TEXT',
      label: 'Topic',
      options: [],
      required: false,
    });
  });

  it.each([
    [{ type: 'SINGLE_SELECT', label: 'Pick' }, ['options']],
    [{ type: 'SINGLE_SELECT', label: 'Pick', options: ['a', 'a'] }, ['options', 1]],
    [{ type: 'SINGLE_SELECT', label: 'Pick', options: [' '] }, ['options', 0]],
    [{ type: 'SHORT_TEXT', label: 'Text', options: ['a'] }, ['options']],
    [{ type: 'SHORT_TEXT', label: '' }, ['label']],
    [{ type: 'SHORT_TEXT', label: 'x'.repeat(201) }, ['label']],
    [{ type: 'SHORT_TEXT', label: 'x', helpText: 'x'.repeat(501) }, ['helpText']],
    [{ type: 'FILE', label: 'x' }, ['type']],
  ])('refuses %j', (input, path) => {
    expect(questionInputSchema.safeParse(input).error?.issues[0]?.path).toEqual(path);
  });

  it('allows at most 20 questions, each id once', () => {
    const one = { type: 'SHORT_TEXT', label: 'x' };
    const id = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';

    expect(
      questionsBodySchema.safeParse({ questions: Array.from({ length: 20 }, () => one) }).success,
    ).toBe(true);
    expect(
      questionsBodySchema.safeParse({ questions: Array.from({ length: 21 }, () => one) }).success,
    ).toBe(false);
    expect(
      questionsBodySchema.safeParse({
        questions: [
          { ...one, id },
          { ...one, id },
        ],
      }).error?.issues[0]?.path,
    ).toEqual(['questions', 1, 'id']);
  });
});

const q = (id: string, type: PublicQuestion['type'], options: string[] = []): PublicQuestion => ({
  id,
  type,
  label: id,
  helpText: null,
  options,
  required: false,
});

describe('parsePrefill', () => {
  const questions = [
    q('q1', 'SHORT_TEXT'),
    q('q2', 'MULTI_SELECT', ['Red', 'Blue']),
    q('q3', 'SINGLE_SELECT', ['A']),
    q('q4', 'CHECKBOX'),
    q('q5', 'NUMBER'),
    q('q6', 'LONG_TEXT'),
  ];

  it('maps name, email and aN to the N-th question', () => {
    const params = new URLSearchParams(
      'name=Sam&email=sam@example.com&a1=Hello&a2=Red&a2=Green&a2=Blue&a3=A&a4=true&a5=7&utm_source=x',
    );

    expect(parsePrefill(params, questions)).toEqual({
      name: 'Sam',
      email: 'sam@example.com',
      answers: { q1: 'Hello', q2: ['Red', 'Blue'], q3: 'A', q4: true, q5: 7 },
    });
  });

  it('drops invalid choices and numbers, and cuts long values', () => {
    const params = new URLSearchParams({
      name: 'x'.repeat(150),
      a1: 'y'.repeat(400),
      a3: 'Z',
      a4: 'no',
      a5: 'abc',
      a6: 'z'.repeat(6000),
    });

    const prefill = parsePrefill(params, questions);

    expect(prefill.name).toHaveLength(100);
    expect(prefill.answers.q1).toHaveLength(300);
    expect(prefill.answers.q6).toHaveLength(5000);
    expect(prefill.answers).not.toHaveProperty('q3');
    expect(prefill.answers).not.toHaveProperty('q4');
    expect(prefill.answers).not.toHaveProperty('q5');
  });

  it('returns only answers for an empty query', () => {
    expect(parsePrefill(new URLSearchParams(), questions)).toEqual({ answers: {} });
  });
});
