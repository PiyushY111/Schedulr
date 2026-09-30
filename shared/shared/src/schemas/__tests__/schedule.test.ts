import { describe, expect, it } from 'vitest';

import {
  overrideBulkSchema,
  overrideDatesSchema,
  overrideRangeQuerySchema,
} from '../date-override';
import { scheduleCreateSchema, scheduleUpdateSchema, weeklyRulesSchema } from '../schedule';

const rule = (weekday: number, start: number, end: number) => ({
  weekday,
  startMinute: start,
  endMinute: end,
});

describe('weeklyRulesSchema', () => {
  it('sorts rules and merges adjacent ranges', () => {
    expect(
      weeklyRulesSchema.parse([rule(2, 540, 720), rule(1, 720, 1020), rule(1, 540, 720)]),
    ).toEqual([rule(1, 540, 1020), rule(2, 540, 720)]);
  });

  it('accepts a full day ending at 24:00, and empty weeks', () => {
    expect(weeklyRulesSchema.parse([rule(7, 0, 1440)])).toEqual([rule(7, 0, 1440)]);
    expect(weeklyRulesSchema.parse([])).toEqual([]);
  });

  it('rejects overlaps on the same weekday, with details for the UI', () => {
    const result = weeklyRulesSchema.safeParse([rule(1, 540, 720), rule(1, 660, 780)]);

    expect(result.success).toBe(false);
    const issue = result.error?.issues[0];
    expect(issue?.path).toEqual([1]);
    expect(issue?.message).toBe('This range overlaps another one on the same day');
    expect((issue as { params?: unknown } | undefined)?.params).toEqual({
      weekday: 1,
      conflictsWith: 0,
    });
  });

  it('allows the same range on different weekdays', () => {
    expect(weeklyRulesSchema.safeParse([rule(1, 540, 720), rule(2, 540, 720)]).success).toBe(true);
  });

  it.each([
    ['weekday 0', [rule(0, 0, 60)], [0, 'weekday']],
    ['weekday 8', [rule(8, 0, 60)], [0, 'weekday']],
    ['an end past 24:00', [rule(1, 0, 1441)], [0, 'endMinute']],
    ['a start after its end', [rule(1, 600, 540)], [0, 'endMinute']],
    [
      '11 ranges on one day',
      Array.from({ length: 11 }, (_, i) => rule(3, i * 100, i * 100 + 30)),
      [10],
    ],
  ])('rejects %s', (_label, rules, path) => {
    const result = weeklyRulesSchema.safeParse(rules);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(path);
  });

  it('rejects more than 70 rules', () => {
    const rules = Array.from({ length: 71 }, (_, i) =>
      rule((i % 7) + 1, Math.floor(i / 7) * 100, Math.floor(i / 7) * 100 + 30),
    );

    expect(weeklyRulesSchema.safeParse(rules).success).toBe(false);
  });
});

describe('schedule create / update', () => {
  it('needs a name and an IANA zone', () => {
    expect(
      scheduleCreateSchema.parse({ name: ' Working hours ', timeZone: 'Asia/Kolkata' }),
    ).toEqual({
      name: 'Working hours',
      timeZone: 'Asia/Kolkata',
    });
    expect(scheduleCreateSchema.safeParse({ name: '', timeZone: 'UTC' }).success).toBe(false);
    expect(scheduleCreateSchema.safeParse({ name: 'x', timeZone: 'Mars/Base' }).success).toBe(
      false,
    );
  });

  it('update needs at least one field', () => {
    expect(scheduleUpdateSchema.safeParse({}).success).toBe(false);
    expect(scheduleUpdateSchema.parse({ name: 'Evenings' })).toEqual({ name: 'Evenings' });
  });
});

describe('overrideBulkSchema', () => {
  const range = (start: number, end: number) => ({ startMinute: start, endMinute: end });

  it('accepts unavailable days and custom hours (merged)', () => {
    expect(
      overrideBulkSchema.parse({ dates: ['2026-12-25'], unavailable: true, ranges: [] }),
    ).toEqual({
      dates: ['2026-12-25'],
      unavailable: true,
      ranges: [],
    });
    expect(
      overrideBulkSchema.parse({
        dates: ['2026-12-24'],
        unavailable: false,
        ranges: [range(720, 900), range(540, 720)],
      }),
    ).toMatchObject({ ranges: [range(540, 900)] });
  });

  it.each([
    ['no dates', { dates: [], unavailable: true, ranges: [] }, ['dates']],
    [
      '61 dates',
      {
        dates: Array.from(
          { length: 61 },
          (_, i) => `2027-01-${String((i % 28) + 1).padStart(2, '0')}`,
        ),
        unavailable: true,
        ranges: [],
      },
      ['dates'],
    ],
    [
      'duplicate dates',
      { dates: ['2026-12-25', '2026-12-25'], unavailable: true, ranges: [] },
      ['dates'],
    ],
    ['a bad date', { dates: ['2026-13-01'], unavailable: true, ranges: [] }, ['dates', 0]],
    [
      'unavailable with ranges',
      { dates: ['2026-12-25'], unavailable: true, ranges: [range(540, 600)] },
      ['ranges'],
    ],
    [
      'available without ranges',
      { dates: ['2026-12-25'], unavailable: false, ranges: [] },
      ['ranges'],
    ],
    [
      'overlapping ranges',
      { dates: ['2026-12-25'], unavailable: false, ranges: [range(540, 720), range(600, 780)] },
      ['ranges', 1],
    ],
    [
      '11 ranges',
      {
        dates: ['2026-12-25'],
        unavailable: false,
        ranges: Array.from({ length: 11 }, (_, i) => range(i * 100, i * 100 + 30)),
      },
      ['ranges'],
    ],
  ])('rejects %s', (_label, input, path) => {
    const result = overrideBulkSchema.safeParse(input);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(path);
  });
});

describe('overrideRangeQuerySchema', () => {
  it.each([
    [{ from: '2026-10-01', to: '2026-10-01' }, true],
    [{ from: '2026-01-01', to: '2027-02-04' }, true],
    [{ from: '2026-01-01', to: '2027-02-05' }, false],
    [{ from: '2026-10-02', to: '2026-10-01' }, false],
    [{ from: '2026-02-30', to: '2026-03-01' }, false],
  ])('%j → %s', (query, valid) => {
    expect(overrideRangeQuerySchema.safeParse(query).success).toBe(valid);
  });
});

describe('overrideDatesSchema', () => {
  it('needs 1–60 unique dates', () => {
    expect(overrideDatesSchema.safeParse({ dates: [] }).success).toBe(false);
    expect(overrideDatesSchema.safeParse({ dates: ['2026-10-01', '2026-10-01'] }).success).toBe(
      false,
    );
    expect(overrideDatesSchema.safeParse({ dates: ['2026-10-01'] }).success).toBe(true);
  });
});
