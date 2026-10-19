import { describe, expect, it } from 'vitest';

import { evaluate } from '../evaluate';
import { routingFormSchema } from '../schema';
import type { RoutingAnswers, RoutingFormInput, RoutingTarget } from '../schema';

const SALES: RoutingTarget = { type: 'message', text: 'Sales' };
const FALLBACK: RoutingTarget = { type: 'message', text: 'Fallback' };

const FIELDS: RoutingFormInput['fields'] = [
  { id: 'company', label: 'Company', type: 'SHORT_TEXT', required: false },
  { id: 'notes', label: 'Notes', type: 'LONG_TEXT', required: false },
  { id: 'email', label: 'Email', type: 'EMAIL', required: false },
  { id: 'phone', label: 'Phone', type: 'PHONE', required: false },
  {
    id: 'topic',
    label: 'Topic',
    type: 'SINGLE_SELECT',
    required: false,
    options: ['Sales', 'Support', 'Billing'],
  },
  {
    id: 'products',
    label: 'Products',
    type: 'MULTI_SELECT',
    required: false,
    options: ['Alpha', 'Beta', 'Gamma'],
  },
  { id: 'seats', label: 'Seats', type: 'NUMBER', required: false },
];

/** A form with one rule holding one condition; the rule sends to SALES, else FALLBACK. */
function oneCondition(condition: Record<string, unknown>) {
  return routingFormSchema.parse({
    fields: FIELDS,
    rules: [{ id: 'r1', position: 0, match: 'all', conditions: [condition], target: SALES }],
    fallback: FALLBACK,
  });
}

const routesTo = (condition: Record<string, unknown>, answers: RoutingAnswers) =>
  evaluate(oneCondition(condition), answers).matched === 'fallback' ? 'fallback' : 'rule';

type Case = [label: string, answers: RoutingAnswers, expected: 'rule' | 'fallback'];

/** The text-like field types share one set of behaviours (D8: trimmed, case-insensitive). */
const TEXT_FIELDS = [
  ['company', 'Acme Corp'],
  ['notes', 'Acme Corp'],
  ['email', 'Acme Corp'],
  ['phone', 'Acme Corp'],
] as const;

describe('evaluation matrix — text fields (short, long, email, phone)', () => {
  describe.each(TEXT_FIELDS)('%s', (fieldId) => {
    const answer = (value: unknown): RoutingAnswers => ({ [fieldId]: value });

    it.each<Case>([
      ['exact', answer('Acme Corp'), 'rule'],
      ['case variant', answer('ACME corp'), 'rule'],
      ['surrounding whitespace', answer('  acme corp \t'), 'rule'],
      ['different value', answer('Globex'), 'fallback'],
      ['empty string', answer(''), 'fallback'],
      ['whitespace only', answer('   '), 'fallback'],
      ['missing', {}, 'fallback'],
    ])('equals — %s', (_label, answers, expected) => {
      expect(routesTo({ fieldId, operator: 'equals', value: 'acme corp' }, answers)).toBe(expected);
    });

    it.each<Case>([
      ['different value', answer('Globex'), 'rule'],
      ['same value', answer('acme corp'), 'fallback'],
      ['case variant of the same', answer('ACME CORP '), 'fallback'],
      ['empty is "not equal"', answer(''), 'rule'],
      ['missing is "not equal"', {}, 'rule'],
    ])('not_equals — %s', (_label, answers, expected) => {
      expect(routesTo({ fieldId, operator: 'not_equals', value: 'Acme Corp' }, answers)).toBe(
        expected,
      );
    });

    it.each<Case>([
      ['substring', answer('The Acme Corp Ltd'), 'rule'],
      ['case variant', answer('the ACME corp ltd'), 'rule'],
      ['absent', answer('Globex'), 'fallback'],
      ['empty', answer(''), 'fallback'],
      ['whitespace only', answer('  '), 'fallback'],
    ])('contains — %s', (_label, answers, expected) => {
      expect(routesTo({ fieldId, operator: 'contains', value: ' ACME ' }, answers)).toBe(expected);
    });

    it.each<Case>([
      ['one of the list', answer('globex'), 'rule'],
      ['case + whitespace variant', answer('  INITECH '), 'rule'],
      ['not in the list', answer('Umbrella'), 'fallback'],
      ['empty', answer(''), 'fallback'],
      ['missing', {}, 'fallback'],
    ])('in_list — %s', (_label, answers, expected) => {
      expect(
        routesTo({ fieldId, operator: 'in_list', value: ['Globex', ' initech '] }, answers),
      ).toBe(expected);
    });

    it.each<Case>([
      ['empty string', answer(''), 'rule'],
      ['whitespace only', answer('   '), 'rule'],
      ['missing', {}, 'rule'],
      ['null', answer(null), 'rule'],
      ['filled', answer('x'), 'fallback'],
    ])('is_empty — %s', (_label, answers, expected) => {
      expect(routesTo({ fieldId, operator: 'is_empty' }, answers)).toBe(expected);
    });

    it.each<Case>([
      ['filled', answer('x'), 'rule'],
      ['whitespace only', answer('  '), 'fallback'],
      ['missing', {}, 'fallback'],
    ])('is_not_empty (is_empty + negate) — %s', (_label, answers, expected) => {
      expect(routesTo({ fieldId, operator: 'is_empty', negate: true }, answers)).toBe(expected);
    });
  });
});

describe('evaluation matrix — single select', () => {
  const answer = (topic: unknown) => ({ topic }) as RoutingAnswers;

  it.each<Case>([
    ['exact', answer('Sales'), 'rule'],
    ['case variant', answer('sales'), 'rule'],
    ['whitespace', answer(' Sales '), 'rule'],
    ['other option', answer('Support'), 'fallback'],
    ['empty', answer(''), 'fallback'],
    ['missing', {}, 'fallback'],
  ])('equals — %s', (_label, answers, expected) => {
    expect(routesTo({ fieldId: 'topic', operator: 'equals', value: 'Sales' }, answers)).toBe(
      expected,
    );
  });

  it.each<Case>([
    ['other option', answer('Billing'), 'rule'],
    ['same option, other case', answer('SALES'), 'fallback'],
    ['empty', answer(''), 'rule'],
  ])('not_equals — %s', (_label, answers, expected) => {
    expect(routesTo({ fieldId: 'topic', operator: 'not_equals', value: 'Sales' }, answers)).toBe(
      expected,
    );
  });

  it.each<Case>([
    ['in the list', answer('Billing'), 'rule'],
    ['case variant', answer('support'), 'rule'],
    ['not in the list', answer('Sales'), 'fallback'],
    ['empty', answer(''), 'fallback'],
  ])('in_list — %s', (_label, answers, expected) => {
    expect(
      routesTo({ fieldId: 'topic', operator: 'in_list', value: ['Support', 'Billing'] }, answers),
    ).toBe(expected);
  });

  it.each<Case>([
    ['empty', answer(''), 'rule'],
    ['missing', {}, 'rule'],
    ['chosen', answer('Sales'), 'fallback'],
  ])('is_empty — %s', (_label, answers, expected) => {
    expect(routesTo({ fieldId: 'topic', operator: 'is_empty' }, answers)).toBe(expected);
  });
});

describe('evaluation matrix — multi select', () => {
  const answer = (products: unknown) => ({ products }) as RoutingAnswers;

  it.each<Case>([
    ['includes it', answer(['Alpha', 'Beta']), 'rule'],
    ['only it, other case', answer(['beta']), 'rule'],
    ['with whitespace', answer([' BETA ']), 'rule'],
    ['without it', answer(['Alpha', 'Gamma']), 'fallback'],
    ['nothing chosen', answer([]), 'fallback'],
    ['missing', {}, 'fallback'],
  ])('contains (includes the value) — %s', (_label, answers, expected) => {
    expect(routesTo({ fieldId: 'products', operator: 'contains', value: 'Beta' }, answers)).toBe(
      expected,
    );
  });

  it.each<Case>([
    ['same set', answer(['Beta', 'Alpha']), 'rule'],
    ['same set, case and duplicates', answer(['alpha', 'BETA', 'beta']), 'rule'],
    ['subset', answer(['Alpha']), 'fallback'],
    ['superset', answer(['Alpha', 'Beta', 'Gamma']), 'fallback'],
    ['nothing chosen', answer([]), 'fallback'],
  ])('equals (same set) — %s', (_label, answers, expected) => {
    expect(
      routesTo({ fieldId: 'products', operator: 'equals', value: ['Alpha', 'Beta'] }, answers),
    ).toBe(expected);
  });

  it.each<Case>([
    ['nothing chosen', answer([]), 'rule'],
    ['missing', {}, 'rule'],
    ['blank entries only', answer(['  ']), 'rule'],
    ['something chosen', answer(['Gamma']), 'fallback'],
  ])('is_empty — %s', (_label, answers, expected) => {
    expect(routesTo({ fieldId: 'products', operator: 'is_empty' }, answers)).toBe(expected);
  });

  it('a single string answer counts as a one-item selection', () => {
    expect(
      routesTo({ fieldId: 'products', operator: 'contains', value: 'Beta' }, answer('beta')),
    ).toBe('rule');
  });
});

describe('evaluation matrix — number', () => {
  const answer = (seats: unknown) => ({ seats }) as RoutingAnswers;

  it.each<Case>([
    ['same number', answer(10), 'rule'],
    ['numeric string', answer(' 10 '), 'rule'],
    ['10.0', answer(10.0), 'rule'],
    ['other number', answer(11), 'fallback'],
    ['empty', answer(''), 'fallback'],
    ['not a number', answer('ten'), 'fallback'],
  ])('equals — %s', (_label, answers, expected) => {
    expect(routesTo({ fieldId: 'seats', operator: 'equals', value: 10 }, answers)).toBe(expected);
  });

  it.each<Case>([
    ['other number', answer(3), 'rule'],
    ['same number', answer(10), 'fallback'],
    ['empty', answer(''), 'rule'],
  ])('not_equals — %s', (_label, answers, expected) => {
    expect(routesTo({ fieldId: 'seats', operator: 'not_equals', value: 10 }, answers)).toBe(
      expected,
    );
  });

  it.each<Case>([
    ['in the list', answer(50), 'rule'],
    ['numeric string in the list', answer('100'), 'rule'],
    ['not in the list', answer(7), 'fallback'],
    ['empty', answer(null), 'fallback'],
  ])('in_list — %s', (_label, answers, expected) => {
    expect(routesTo({ fieldId: 'seats', operator: 'in_list', value: [50, 100] }, answers)).toBe(
      expected,
    );
  });

  it.each<Case>([
    ['empty', answer(''), 'rule'],
    ['missing', {}, 'rule'],
    ['zero is an answer', answer(0), 'fallback'],
  ])('is_empty — %s', (_label, answers, expected) => {
    expect(routesTo({ fieldId: 'seats', operator: 'is_empty' }, answers)).toBe(expected);
  });
});

describe('negate works on every operator', () => {
  it('flips equals, contains and in_list', () => {
    expect(
      routesTo(
        { fieldId: 'topic', operator: 'equals', value: 'Sales', negate: true },
        { topic: 'Sales' },
      ),
    ).toBe('fallback');
    expect(
      routesTo(
        { fieldId: 'company', operator: 'contains', value: 'x', negate: true },
        { company: 'abc' },
      ),
    ).toBe('rule');
    expect(
      routesTo({ fieldId: 'seats', operator: 'in_list', value: [1], negate: true }, { seats: 2 }),
    ).toBe('rule');
  });
});

describe('rules: first match wins; all vs any', () => {
  const TO_A: RoutingTarget = { type: 'message', text: 'A' };
  const TO_B: RoutingTarget = { type: 'message', text: 'B' };
  const isSales = { fieldId: 'topic', operator: 'equals', value: 'Sales' };
  const bigTeam = { fieldId: 'seats', operator: 'in_list', value: [50, 100] };

  const form = (match: 'all' | 'any', positions: [number, number] = [0, 1]) =>
    routingFormSchema.parse({
      fields: FIELDS,
      rules: [
        { id: 'a', position: positions[0], match, conditions: [isSales, bigTeam], target: TO_A },
        { id: 'b', position: positions[1], match: 'any', conditions: [isSales], target: TO_B },
      ],
      fallback: FALLBACK,
    });

  it('stops at the first rule (by position) that matches', () => {
    const result = evaluate(form('any'), { topic: 'Sales', seats: 3 });

    expect(result.matched).toEqual({ ruleId: 'a' });
    expect(result.target).toEqual(TO_A);
    // Later rules are not evaluated once one matched.
    expect(result.trace.map((step) => step.ruleId)).toEqual(['a']);
  });

  it('orders by position, not by array order', () => {
    const result = evaluate(form('any', [5, 2]), { topic: 'Sales' });

    expect(result.matched).toEqual({ ruleId: 'b' });
  });

  it('"all" needs every condition; "any" needs one', () => {
    expect(evaluate(form('all'), { topic: 'Sales', seats: 3 }).matched).toEqual({ ruleId: 'b' });
    expect(evaluate(form('all'), { topic: 'Sales', seats: 50 }).matched).toEqual({ ruleId: 'a' });
    expect(evaluate(form('any'), { topic: 'Billing', seats: 100 }).matched).toEqual({
      ruleId: 'a',
    });
  });

  it('falls back when no rule matches', () => {
    const result = evaluate(form('all'), { topic: 'Billing' });

    expect(result).toMatchObject({ matched: 'fallback', target: FALLBACK });
    expect(result.trace.map((step) => [step.ruleId, step.matched])).toEqual([
      ['a', false],
      ['b', false],
    ]);
  });

  it('a form without rules always falls back', () => {
    const empty = routingFormSchema.parse({ fields: FIELDS, rules: [], fallback: FALLBACK });

    expect(evaluate(empty, { topic: 'Sales' })).toEqual({
      matched: 'fallback',
      target: FALLBACK,
      trace: [],
    });
  });
});

describe('the trace explains each condition', () => {
  it('records the normalised answer, the expected value and the result', () => {
    const result = evaluate(
      oneCondition({ fieldId: 'topic', operator: 'in_list', value: ['Sales', 'Support'] }),
      { topic: '  SUPPORT ' },
    );

    expect(result.trace).toEqual([
      {
        ruleId: 'r1',
        position: 0,
        match: 'all',
        matched: true,
        conditions: [
          {
            fieldId: 'topic',
            operator: 'in_list',
            negate: false,
            actual: 'support',
            expected: ['sales', 'support'],
            result: true,
          },
        ],
      },
    ]);
  });
});

describe('total: never throws for a valid form', () => {
  const form = oneCondition({ fieldId: 'seats', operator: 'equals', value: 1 });
  const odd: unknown[] = [undefined, null, {}, [], [1, 2], true, Number.NaN, 'x'.repeat(10_000)];

  it.each(odd.map((value) => [String(value).slice(0, 20), value]))('answer %s', (_label, value) => {
    expect(() => evaluate(form, { seats: value })).not.toThrow();
    expect(() => evaluate(form, { unknown: value })).not.toThrow();
  });
});

describe('odd inputs stay total', () => {
  it('compares a numeric answer to a text field as its text', () => {
    expect(routesTo({ fieldId: 'company', operator: 'equals', value: '42' }, { company: 42 })).toBe(
      'rule',
    );
  });

  it('reads the answer of a field the form lost as plain text', () => {
    const valid = oneCondition({ fieldId: 'company', operator: 'is_empty' });
    const broken = { ...valid, fields: [] };

    expect(evaluate(broken, { company: 'x' }).matched).toBe('fallback');
    expect(evaluate(broken, {}).matched).toEqual({ ruleId: 'r1' });
  });
});
