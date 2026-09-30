import { describe, expect, it } from 'vitest';

import { formatUnit, toUnit } from '../fields/unit.ts';

describe('toUnit', () => {
  it.each([
    [0, 0, 'minutes', '0 min'],
    [90, 90, 'minutes', '90 min'],
    [120, 2, 'hours', '2 h'],
    [1440, 1, 'days', '1 day'],
    [2880, 2, 'days', '2 days'],
    [1500, 25, 'hours', '25 h'],
    [-5, -5, 'minutes', '-5 min'],
  ] as const)('%i → %s %s (%s)', (minutes, amount, unit, text) => {
    expect(toUnit(minutes)).toEqual({ amount, unit });
    expect(formatUnit(minutes)).toBe(text);
  });
});
