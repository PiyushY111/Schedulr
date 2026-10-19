import { describe, expect, it } from 'vitest';

import {
  routingFormCreateSchema,
  routingFormPatchSchema,
  routingRuleCreateSchema,
  routingRuleOrderSchema,
  routingRulePatchSchema,
  routingSlugSchema,
  routingSubmitSchema,
  routingTestSchema,
} from '../api';

const MESSAGE = { type: 'message', text: 'Thanks!' } as const;
const CONDITION = { fieldId: 'topic', operator: 'equals', value: 'Sales' } as const;

describe('routingSlugSchema', () => {
  it('trims and lower-cases a slug', () => {
    expect(routingSlugSchema.parse('  Sales-Intake ')).toBe('sales-intake');
  });

  it.each(['', 'a--b', '-ab', 'ab-', 'a b', 'a_b', 'x'.repeat(61)])('rejects %j', (slug) => {
    expect(routingSlugSchema.safeParse(slug).success).toBe(false);
  });
});

describe('routingFormCreateSchema', () => {
  it('defaults the fields to an empty list', () => {
    const parsed = routingFormCreateSchema.parse({
      slug: 'contact',
      title: ' Contact us ',
      fallback: MESSAGE,
    });

    expect(parsed).toEqual({ slug: 'contact', title: 'Contact us', fields: [], fallback: MESSAGE });
  });

  it('needs a fallback and a title, and refuses unknown keys', () => {
    expect(routingFormCreateSchema.safeParse({ slug: 'a', title: 'A' }).success).toBe(false);
    expect(
      routingFormCreateSchema.safeParse({ slug: 'a', title: ' ', fallback: MESSAGE }).success,
    ).toBe(false);
    expect(
      routingFormCreateSchema.safeParse({ slug: 'a', title: 'A', fallback: MESSAGE, rules: [] })
        .success,
    ).toBe(false);
  });
});

describe('routingFormPatchSchema', () => {
  it('accepts one change, including clearing the description', () => {
    expect(routingFormPatchSchema.parse({ description: null })).toEqual({ description: null });
    expect(routingFormPatchSchema.parse({ active: false })).toEqual({ active: false });
  });

  it('refuses an empty patch', () => {
    expect(routingFormPatchSchema.safeParse({}).success).toBe(false);
  });
});

describe('rule bodies', () => {
  it('creates a rule with at least one condition', () => {
    const rule = { match: 'all', conditions: [CONDITION], target: MESSAGE };

    expect(routingRuleCreateSchema.parse(rule)).toEqual({
      ...rule,
      conditions: [{ ...CONDITION, negate: false }],
    });
    expect(routingRuleCreateSchema.safeParse({ ...rule, conditions: [] }).success).toBe(false);
  });

  it('patches part of a rule but not nothing', () => {
    expect(routingRulePatchSchema.parse({ match: 'any' })).toEqual({ match: 'any' });
    expect(routingRulePatchSchema.safeParse({}).success).toBe(false);
  });

  it('orders rules by their uuids', () => {
    const id = '9f000000-0000-4000-8000-000000000001';

    expect(routingRuleOrderSchema.parse({ ids: [id] })).toEqual({ ids: [id] });
    expect(routingRuleOrderSchema.safeParse({ ids: ['rule-1'] }).success).toBe(false);
  });
});

describe('answers', () => {
  it('takes any answer values for the test panel (the form checks them)', () => {
    expect(routingTestSchema.parse({ answers: { topic: ['a'], n: 3 } })).toEqual({
      answers: { topic: ['a'], n: 3 },
    });
  });

  it('keeps only the five utm keys on a submission', () => {
    expect(routingSubmitSchema.parse({ answers: {}, utm: { utm_source: ' news ' } })).toEqual({
      answers: {},
      utm: { utm_source: 'news' },
    });
    expect(routingSubmitSchema.safeParse({ answers: {}, utm: { gclid: 'x' } }).success).toBe(false);
  });
});
