import { describe, expect, it } from 'vitest';

import {
  fromWeekForm,
  orderedWeekdays,
  timeOptions,
  toWeekForm,
  weekIssues,
} from '../lib/rules-form.ts';

const rule = (weekday: number, startMinute: number, endMinute: number) => ({
  weekday,
  startMinute,
  endMinute,
});

describe('toWeekForm / fromWeekForm', () => {
  it('groups rules by weekday and flattens them back, skipping disabled days', () => {
    const form = toWeekForm([rule(1, 780, 1020), rule(1, 540, 720), rule(3, 600, 660)]);

    expect(form[1]).toEqual({
      enabled: true,
      ranges: [
        { startMinute: 540, endMinute: 720 },
        { startMinute: 780, endMinute: 1020 },
      ],
    });
    expect(form[2]).toEqual({ enabled: false, ranges: [] });
    expect(fromWeekForm({ ...form, 3: { ranges: form[3]?.ranges ?? [], enabled: false } })).toEqual(
      [rule(1, 540, 720), rule(1, 780, 1020)],
    );
  });
});

describe('orderedWeekdays', () => {
  it('starts on Monday or Sunday', () => {
    expect(orderedWeekdays('MONDAY')).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(orderedWeekdays('SUNDAY')).toEqual([7, 1, 2, 3, 4, 5, 6]);
  });
});

describe('timeOptions', () => {
  it('offers every 15 minutes up to 24:00', () => {
    const options = timeOptions('H24');

    expect(options).toHaveLength(97);
    expect(options.at(-1)).toEqual({ value: 1440, label: '24:00' });
    expect(timeOptions('H12').at(-1)?.label).toBe('12:00 AM (next day)');
    expect(timeOptions('H12').find((option) => option.value === 1020)?.label).toBe('5:00 PM');
  });
});

describe('weekIssues', () => {
  it('maps schema issues back to the day and range', () => {
    const form = toWeekForm([rule(1, 540, 720), rule(1, 700, 800), rule(2, 600, 540)]);

    expect(weekIssues(form)).toEqual({
      '1:1': 'This range overlaps another one on the same day',
      '2:0': 'End time must be after the start time',
    });
  });
});
