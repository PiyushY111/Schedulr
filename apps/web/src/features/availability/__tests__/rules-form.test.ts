import { describe, expect, it } from 'vitest';

import { durationText, rangeMinutes } from '../lib/rules-form.ts';

describe('rangeMinutes', () => {
  it('adds up every range of a day', () => {
    expect(
      rangeMinutes([
        { startMinute: 540, endMinute: 720 },
        { startMinute: 780, endMinute: 1020 },
      ]),
    ).toBe(420);
  });

  it('is zero for a closed day', () => {
    expect(rangeMinutes([])).toBe(0);
  });

  it('ignores a range that ends before it starts (shown as an error in the editor)', () => {
    expect(rangeMinutes([{ startMinute: 600, endMinute: 540 }])).toBe(0);
  });
});

describe('durationText', () => {
  it.each([
    [480, '8 h'],
    [450, '7 h 30 min'],
    [45, '45 min'],
    [0, '0 min'],
    [2400, '40 h'],
  ])('shows %i minutes as "%s"', (minutes, text) => {
    expect(durationText(minutes)).toBe(text);
  });
});
