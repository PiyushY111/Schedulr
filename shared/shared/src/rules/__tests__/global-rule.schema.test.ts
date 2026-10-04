import { describe, expect, it } from 'vitest';

import {
  globalRuleConfigSchemas,
  globalRuleCreateSchema,
  globalRulePatchSchema,
  globalRuleSchema,
  isSingletonRuleType,
  parseStoredRule,
} from '../global-rule.schema';

const valid = (rule: unknown) => globalRuleSchema.safeParse(rule).success;
const messages = (rule: unknown) => {
  const result = globalRuleSchema.safeParse(rule);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

describe('globalRuleSchema', () => {
  it.each([
    [{ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 1 } }, true],
    [{ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 50 } }, true],
    [{ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 0 } }, false],
    [{ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 51 } }, false],
    [{ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 2.5 } }, false],
    [{ type: 'MAX_MEETINGS_PER_WEEK', config: { limit: 200 } }, true],
    [{ type: 'MAX_MEETINGS_PER_WEEK', config: { limit: 201 } }, false],
    [{ type: 'MAX_MEETING_HOURS_PER_DAY', config: { minutes: 240 } }, true],
    [{ type: 'MAX_MEETING_HOURS_PER_DAY', config: { minutes: 10 } }, false],
    [{ type: 'MAX_MEETING_HOURS_PER_DAY', config: { minutes: 50 } }, false],
    [{ type: 'MAX_MEETING_HOURS_PER_DAY', config: { minutes: 1455 } }, false],
    [{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [3] } }, true],
    [{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [1, 2, 3, 4, 5, 6] } }, true],
    [{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [1, 2, 3, 4, 5, 6, 7] } }, false],
    [{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [] } }, false],
    [{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [3, 3] } }, false],
    [{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [0] } }, false],
    [{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [8] } }, false],
    [{ type: 'FOCUS_BLOCK', config: { weekdays: [1, 3], startMinute: 540, endMinute: 660 } }, true],
    [
      {
        type: 'FOCUS_BLOCK',
        config: { weekdays: [1], startMinute: 540, endMinute: 660, label: 'Deep work' },
      },
      true,
    ],
    [{ type: 'FOCUS_BLOCK', config: { weekdays: [1], startMinute: 660, endMinute: 660 } }, false],
    [{ type: 'FOCUS_BLOCK', config: { weekdays: [1], startMinute: 700, endMinute: 660 } }, false],
    [{ type: 'FOCUS_BLOCK', config: { weekdays: [], startMinute: 540, endMinute: 660 } }, false],
    [{ type: 'FOCUS_BLOCK', config: { weekdays: [1], startMinute: 0, endMinute: 1441 } }, false],
    [
      {
        type: 'FOCUS_BLOCK',
        config: { weekdays: [1], startMinute: 0, endMinute: 60, label: 'x'.repeat(61) },
      },
      false,
    ],
    [{ type: 'MIN_GAP', config: { minutes: 5 } }, true],
    [{ type: 'MIN_GAP', config: { minutes: 240 } }, true],
    [{ type: 'MIN_GAP', config: { minutes: 4 } }, false],
    [{ type: 'MIN_GAP', config: { minutes: 241 } }, false],
  ])('%j → valid: %s', (rule, expected) => {
    expect(valid(rule)).toBe(expected);
  });

  it('rejects an unknown type with a message listing the types', () => {
    const found = messages({ type: 'NO_MONDAYS', config: {} });

    expect(found).toHaveLength(1);
    expect(found[0]).toContain('MAX_MEETINGS_PER_DAY');
    expect(found[0]).toContain('MIN_GAP');
  });

  it('names the duplicate weekday and the inverted focus block', () => {
    expect(messages({ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [2, 2] } })).toEqual([
      'Each weekday can appear once',
    ]);
    expect(
      messages({
        type: 'FOCUS_BLOCK',
        config: { weekdays: [1], startMinute: 600, endMinute: 540 },
      }),
    ).toEqual(['End must be after start']);
  });

  it('refuses unknown config keys', () => {
    expect(valid({ type: 'MIN_GAP', config: { minutes: 10, extra: true } })).toBe(false);
  });
});

describe('globalRuleCreateSchema', () => {
  it('accepts active and position next to the rule', () => {
    const parsed = globalRuleCreateSchema.parse({
      type: 'MIN_GAP',
      config: { minutes: 15 },
      active: false,
      position: 2,
    });

    expect(parsed).toEqual({
      type: 'MIN_GAP',
      config: { minutes: 15 },
      active: false,
      position: 2,
    });
  });

  it('refuses unknown top-level keys', () => {
    const result = globalRuleCreateSchema.safeParse({
      type: 'MIN_GAP',
      config: { minutes: 15 },
      ownerId: 'x',
    });

    expect(result.success).toBe(false);
  });
});

describe('globalRulePatchSchema', () => {
  it('refuses a type change', () => {
    expect(globalRulePatchSchema.safeParse({ type: 'MIN_GAP', active: true }).success).toBe(false);
  });

  it('refuses an empty patch', () => {
    expect(globalRulePatchSchema.safeParse({}).success).toBe(false);
  });

  it('accepts config, active and position', () => {
    expect(
      globalRulePatchSchema.safeParse({ config: { limit: 3 }, active: false, position: 1 }).success,
    ).toBe(true);
  });
});

describe('parseStoredRule', () => {
  it('returns the rule for valid stored JSON', () => {
    expect(parseStoredRule('MAX_MEETINGS_PER_DAY', { limit: 3 })).toEqual({
      type: 'MAX_MEETINGS_PER_DAY',
      config: { limit: 3 },
    });
  });

  it('returns null for JSON that no longer matches', () => {
    expect(parseStoredRule('MAX_MEETINGS_PER_DAY', { limit: 'three' })).toBeNull();
    expect(parseStoredRule('GONE', {})).toBeNull();
  });
});

describe('singletons and config schemas', () => {
  it('only focus blocks may repeat', () => {
    expect(isSingletonRuleType('FOCUS_BLOCK')).toBe(false);
    expect(isSingletonRuleType('MIN_GAP')).toBe(true);
  });

  it('exposes one config schema per type', () => {
    expect(globalRuleConfigSchemas.MIN_GAP.safeParse({ minutes: 30 }).success).toBe(true);
  });
});
