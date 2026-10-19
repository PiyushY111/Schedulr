import { describe, expect, it } from 'vitest';

import { OPERATORS_BY_FIELD_TYPE } from '../operators';
import {
  answersSchemaFor,
  routingFieldsSchema,
  routingFormSchema,
  routingTargetSchema,
} from '../schema';

const FIELDS = [
  {
    id: 'topic',
    label: 'Topic',
    type: 'SINGLE_SELECT',
    required: true,
    options: ['Sales', 'Support'],
  },
  { id: 'email', label: 'Email', type: 'EMAIL', required: true },
  { id: 'products', label: 'Products', type: 'MULTI_SELECT', required: false, options: ['A', 'B'] },
  { id: 'seats', label: 'Seats', type: 'NUMBER', required: false },
  { id: 'phone', label: 'Phone', type: 'PHONE', required: false },
];
const FALLBACK = { type: 'message', text: 'Thanks' };

const form = (overrides: Record<string, unknown> = {}) => ({
  fields: FIELDS,
  rules: [
    {
      id: 'r1',
      position: 0,
      match: 'all',
      conditions: [{ fieldId: 'topic', operator: 'equals', value: 'Sales' }],
      target: FALLBACK,
    },
  ],
  fallback: FALLBACK,
  ...overrides,
});

const issues = (input: unknown) =>
  (routingFormSchema.safeParse(input).error?.issues ?? []).map((issue) => issue.message);

describe('routingFormSchema', () => {
  it('accepts a valid form', () => {
    expect(routingFormSchema.safeParse(form()).success).toBe(true);
  });

  it('requires a fallback target', () => {
    const { fallback: _fallback, ...withoutFallback } = form();

    expect(routingFormSchema.safeParse(withoutFallback).success).toBe(false);
    expect(routingFormSchema.safeParse({ ...form(), fallback: null }).success).toBe(false);
  });

  it.each([
    ['contains on a single select', { fieldId: 'topic', operator: 'contains', value: 'Sales' }],
    ['in_list on a multi select', { fieldId: 'products', operator: 'in_list', value: ['A'] }],
    ['not_equals on a multi select', { fieldId: 'products', operator: 'not_equals', value: ['A'] }],
    ['contains on a number', { fieldId: 'seats', operator: 'contains', value: '1' }],
    ['an unknown operator', { fieldId: 'email', operator: 'starts_with', value: 'a' }],
  ])('refuses an operator the field type does not allow: %s', (_label, condition) => {
    expect(
      routingFormSchema.safeParse(
        form({
          rules: [
            { id: 'r1', position: 0, match: 'all', conditions: [condition], target: FALLBACK },
          ],
        }),
      ).success,
    ).toBe(false);
  });

  it.each([
    ['a field that does not exist', { fieldId: 'nope', operator: 'is_empty' }, 'Unknown field'],
    [
      'a select value not among the options',
      { fieldId: 'topic', operator: 'equals', value: 'Billing' },
      'Choose one of the field options',
    ],
    ['a missing value', { fieldId: 'email', operator: 'equals' }, 'Add a value'],
    ['a blank value', { fieldId: 'email', operator: 'equals', value: '  ' }, 'Add a value'],
    [
      'a value on is_empty',
      { fieldId: 'email', operator: 'is_empty', value: 'x' },
      'is_empty takes no value',
    ],
    ['text for a number', { fieldId: 'seats', operator: 'equals', value: 'ten' }, 'Use a number'],
    ['an empty list', { fieldId: 'email', operator: 'in_list', value: [] }, 'Add a value'],
  ])('refuses a condition with %s', (_label, condition, message) => {
    expect(
      issues(
        form({
          rules: [
            { id: 'r1', position: 0, match: 'all', conditions: [condition], target: FALLBACK },
          ],
        }),
      ),
    ).toContain(message);
  });

  it('refuses duplicate field ids, duplicate rule ids and duplicate positions', () => {
    expect(issues(form({ fields: [...FIELDS, FIELDS[1]] }))).toContain('Field ids must be unique');
    const rule = form().rules[0];
    expect(issues(form({ rules: [rule, { ...rule, position: 1 }] }))).toContain(
      'Rule ids must be unique',
    );
    expect(issues(form({ rules: [rule, { ...rule, id: 'r2' }] }))).toContain(
      'Rule positions must be unique',
    );
  });

  it('refuses select fields without options and options on other types', () => {
    expect(
      routingFieldsSchema.safeParse([
        { id: 't', label: 'T', type: 'SINGLE_SELECT', required: false },
      ]).success,
    ).toBe(false);
    expect(
      routingFieldsSchema.safeParse([
        { id: 't', label: 'T', type: 'SHORT_TEXT', required: false, options: ['a'] },
      ]).success,
    ).toBe(false);
  });

  it('every field type has is_empty, and the matrix is the documented one', () => {
    expect(OPERATORS_BY_FIELD_TYPE).toEqual({
      SHORT_TEXT: ['equals', 'not_equals', 'contains', 'in_list', 'is_empty'],
      LONG_TEXT: ['equals', 'not_equals', 'contains', 'in_list', 'is_empty'],
      EMAIL: ['equals', 'not_equals', 'contains', 'in_list', 'is_empty'],
      PHONE: ['equals', 'not_equals', 'contains', 'in_list', 'is_empty'],
      SINGLE_SELECT: ['equals', 'not_equals', 'in_list', 'is_empty'],
      MULTI_SELECT: ['equals', 'contains', 'is_empty'],
      NUMBER: ['equals', 'not_equals', 'in_list', 'is_empty'],
    });
  });
});

describe('routingTargetSchema', () => {
  it('accepts an https URL and keeps the utm flag', () => {
    expect(
      routingTargetSchema.parse({
        type: 'external_url',
        url: 'https://example.com/a?b=1',
        passUtm: true,
      }),
    ).toEqual({ type: 'external_url', url: 'https://example.com/a?b=1', passUtm: true });
  });

  it.each([
    'http://example.com',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,hi',
    'ftp://example.com',
    '//example.com',
    'example.com',
    'https://user:pass@example.com',
  ])('refuses %s', (url) => {
    expect(routingTargetSchema.safeParse({ type: 'external_url', url }).success).toBe(false);
  });

  it('takes an event type with a prefill mapping', () => {
    const target = routingTargetSchema.parse({
      type: 'event_type',
      eventTypeId: '7d1c2b3a-0000-4000-8000-000000000001',
      prefill: { email: 'email', topic: '7d1c2b3a-0000-4000-8000-000000000002' },
    });

    expect(target).toMatchObject({ type: 'event_type', prefill: { email: 'email' } });
  });

  it('refuses an empty or over-long message', () => {
    expect(routingTargetSchema.safeParse({ type: 'message', text: ' ' }).success).toBe(false);
    expect(routingTargetSchema.safeParse({ type: 'message', text: 'x'.repeat(2001) }).success).toBe(
      false,
    );
  });

  it('refuses a prefill mapping from a field the form does not have', () => {
    expect(
      issues(
        form({
          fallback: {
            type: 'event_type',
            eventTypeId: '7d1c2b3a-0000-4000-8000-000000000001',
            prefill: { ghost: 'name' },
          },
        }),
      ),
    ).toContain('Unknown field');
  });
});

describe('answersSchemaFor (public submit)', () => {
  const schema = answersSchemaFor(routingFieldsSchema.parse(FIELDS));

  it('accepts valid answers and normalises them', () => {
    expect(
      schema.parse({
        topic: 'sales',
        email: ' A@Example.com ',
        products: ['b', 'A'],
        seats: '12',
        phone: '+44 20 7946 0958',
      }),
    ).toEqual({
      topic: 'Sales',
      email: 'a@example.com',
      products: ['B', 'A'],
      seats: 12,
      phone: '+442079460958',
    });
  });

  it.each([
    ['a missing required answer', { email: 'a@b.co' }],
    ['a bad email', { topic: 'Sales', email: 'nope' }],
    ['an unknown option', { topic: 'Billing', email: 'a@b.co' }],
    ['an unknown field', { topic: 'Sales', email: 'a@b.co', extra: 'x' }],
    ['a bad phone', { topic: 'Sales', email: 'a@b.co', phone: '123' }],
  ])('refuses %s', (_label, answers) => {
    expect(schema.safeParse(answers).success).toBe(false);
  });

  it('lets optional answers be blank', () => {
    expect(schema.parse({ topic: 'Support', email: 'a@b.co', seats: '', products: [] })).toEqual({
      topic: 'Support',
      email: 'a@b.co',
    });
  });
});

describe('schema edge cases', () => {
  const condition = (value: unknown, fieldId = 'email', operator = 'equals') =>
    issues(
      form({
        rules: [
          {
            id: 'r1',
            position: 0,
            match: 'all',
            conditions: [{ fieldId, operator, value }],
            target: FALLBACK,
          },
        ],
      }),
    );

  it('wants one value or a list, as the operator needs', () => {
    expect(condition(['a'])).toContain('Use one value');
    expect(condition('a', 'email', 'in_list')).toContain('Use a list of values');
    expect(condition(['a', '  '], 'email', 'in_list')).toContain('Add a value');
    expect(condition([1], 'seats', 'equals')).toContain('Use a number');
  });

  it('refuses duplicate options (case-insensitively)', () => {
    expect(
      routingFieldsSchema.safeParse([
        { id: 't', label: 'T', type: 'SINGLE_SELECT', required: false, options: ['A', ' a'] },
      ]).success,
    ).toBe(false);
  });

  it('refuses an https address that does not parse', () => {
    expect(
      routingTargetSchema.safeParse({ type: 'external_url', url: 'https://exa mple.com' }).success,
    ).toBe(false);
  });

  it('checks long text and multi select answers', () => {
    const schema = answersSchemaFor(
      routingFieldsSchema.parse([
        { id: 'story', label: 'Story', type: 'LONG_TEXT', required: true },
        { id: 'short', label: 'Short', type: 'SHORT_TEXT', required: false },
        { id: 'many', label: 'Many', type: 'MULTI_SELECT', required: false, options: ['A', 'B'] },
      ]),
    );

    expect(schema.safeParse({ story: '   ' }).success).toBe(false);
    expect(schema.safeParse({ story: 'ok', many: ['a', 'A'] }).success).toBe(false);
    expect(schema.parse({ story: ' ok ', short: ' hi ' })).toEqual({ story: 'ok', short: 'hi' });
  });
});
