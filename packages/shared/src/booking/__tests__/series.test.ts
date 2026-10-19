import { describe, expect, it } from 'vitest';

import { recurrenceRequestSchema, seriesCancelSchema, seriesDatesOf } from '../series';

const member = (
  id: string,
  overrides: Partial<{
    occurrenceIndex: number | null;
    recurrenceId: number | null;
    start: number;
    status: string;
  }> = {},
) => ({
  id,
  occurrenceIndex: null,
  recurrenceId: null,
  start: 0,
  status: 'CONFIRMED',
  ...overrides,
});

describe('seriesDatesOf', () => {
  it('lists the rule dates in order, each held by its own booking', () => {
    const dates = seriesDatesOf([
      member('b', { occurrenceIndex: 1, start: 20 }),
      member('a', { occurrenceIndex: 0, start: 10 }),
    ]);

    expect(dates.map(({ rule, holder }) => [rule.id, holder.id])).toEqual([
      ['a', 'a'],
      ['b', 'b'],
    ]);
  });

  it('hands a rescheduled date to the live booking that replaced it, across a chain', () => {
    const dates = seriesDatesOf([
      member('rule', { occurrenceIndex: 0, start: 10, status: 'RESCHEDULED' }),
      member('moved-1', { recurrenceId: 10, start: 15, status: 'RESCHEDULED' }),
      member('moved-2', { recurrenceId: 10, start: 18 }),
    ]);

    expect(dates.map(({ holder }) => holder.id)).toEqual(['moved-2']);
  });

  it('keeps the latest replacement when none is live, and the rule date without any', () => {
    expect(
      seriesDatesOf([
        member('rule', { occurrenceIndex: 0, start: 10, status: 'RESCHEDULED' }),
        member('moved', { recurrenceId: 10, start: 15, status: 'RESCHEDULED' }),
      ])[0]?.holder.id,
    ).toBe('moved');
    expect(
      seriesDatesOf([member('rule', { occurrenceIndex: 0, start: 10, status: 'RESCHEDULED' })])[0]
        ?.holder.id,
    ).toBe('rule');
  });
});

describe('series schemas', () => {
  it('accepts 2 to 24 dates, weekly or biweekly', () => {
    expect(recurrenceRequestSchema.safeParse({ freq: 'BIWEEKLY', count: 24 }).success).toBe(true);
    expect(recurrenceRequestSchema.safeParse({ freq: 'WEEKLY', count: 1 }).success).toBe(false);
    expect(recurrenceRequestSchema.safeParse({ freq: 'MONTHLY', count: 3 }).success).toBe(false);
  });

  it('cancels one date by uid, or all future ones', () => {
    expect(seriesCancelSchema.safeParse({ scope: 'one', uid: 'abc' }).success).toBe(true);
    expect(seriesCancelSchema.safeParse({ scope: 'one' }).success).toBe(false);
    expect(seriesCancelSchema.safeParse({ scope: 'future', reason: 'Done' }).success).toBe(true);
  });
});
