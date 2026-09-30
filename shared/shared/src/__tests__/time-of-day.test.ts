import { describe, expect, it } from 'vitest';

import { formatMinute, normaliseRanges, parseTime } from '../time-of-day';

describe('formatMinute', () => {
  it.each([
    [0, 'H24', '00:00'],
    [540, 'H24', '09:00'],
    [1050, 'H24', '17:30'],
    [1440, 'H24', '24:00'],
    [0, 'H12', '12:00 AM'],
    [540, 'H12', '9:00 AM'],
    [720, 'H12', '12:00 PM'],
    [1050, 'H12', '5:30 PM'],
    [1440, 'H12', '12:00 AM'],
  ] as const)('%i in %s → %s', (minute, format, text) => {
    expect(formatMinute(minute, format)).toBe(text);
  });
});

describe('parseTime', () => {
  it.each([
    ['09:00', 540],
    ['9:00', 540],
    ['17:30', 1050],
    ['24:00', 1440],
    ['9:00 AM', 540],
    ['9am', 540],
    ['12:00 AM', 0],
    ['12:00 PM', 720],
    ['5:30 pm', 1050],
    ['  7:15 PM ', 1155],
  ])('%j → %i', (text, minute) => {
    expect(parseTime(text)).toBe(minute);
  });

  it.each(['', '25:00', '9:60', '13:00 PM', '0:00 AM', 'noon', '24:30'])('%j → null', (text) => {
    expect(parseTime(text)).toBeNull();
  });
});

describe('normaliseRanges', () => {
  it('sorts and merges touching and overlapping ranges', () => {
    expect(
      normaliseRanges([
        { startMinute: 720, endMinute: 900 },
        { startMinute: 540, endMinute: 720 },
        { startMinute: 1000, endMinute: 1100 },
        { startMinute: 1050, endMinute: 1200 },
      ]),
    ).toEqual([
      { startMinute: 540, endMinute: 900 },
      { startMinute: 1000, endMinute: 1200 },
    ]);
  });

  it('keeps separate ranges and does not mutate its input', () => {
    const input = [
      { startMinute: 600, endMinute: 660 },
      { startMinute: 540, endMinute: 570 },
    ];

    expect(normaliseRanges(input)).toEqual([
      { startMinute: 540, endMinute: 570 },
      { startMinute: 600, endMinute: 660 },
    ]);
    expect(input[0]?.startMinute).toBe(600);
  });
});
