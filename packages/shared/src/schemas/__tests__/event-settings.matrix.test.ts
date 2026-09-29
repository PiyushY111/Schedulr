import { describe, expect, it } from 'vitest';

import { EVENT_SETTINGS_MATRIX as matrix, VALID_EVENT_SETTINGS as valid } from '../../testing';
import { eventSettingsSchema, fromSettingsRow, toSettingsRow } from '../event-settings';

describe('eventSettingsSchema validation matrix', () => {
  it('has at least 30 rows', () => {
    expect(matrix.length).toBeGreaterThanOrEqual(30);
  });

  it.each(matrix)('$name → valid: $valid', ({ input, valid: expected, path }) => {
    const result = eventSettingsSchema.safeParse({ ...valid, ...input });

    expect(result.success).toBe(expected);
    if (!expected && path) expect(result.error?.issues[0]?.path).toEqual(path);
  });

  it('writes messages as sentences for people', () => {
    const result = eventSettingsSchema.safeParse({ ...valid, dailyLimit: 5, weeklyLimit: 3 });

    expect(result.error?.issues[0]?.message).toBe('Weekly limit must be at least the daily limit');
  });
});

describe('row mappers', () => {
  const validRows = matrix.filter((row) => row.valid);

  it.each(validRows)('round-trips $name', ({ input }) => {
    const settings = eventSettingsSchema.parse({ ...valid, ...input });

    expect(fromSettingsRow(toSettingsRow(settings))).toEqual(settings);
  });

  it('flattens the unions onto the database columns', () => {
    const settings = eventSettingsSchema.parse({
      ...valid,
      window: { type: 'RANGE', start: '2026-10-01', end: '2026-10-31' },
      guests: { allow: true, max: 4 },
      timeZone: { mode: 'FIXED', zone: 'Asia/Kolkata' },
    });

    expect(toSettingsRow(settings)).toMatchObject({
      windowType: 'RANGE',
      windowRollingDays: null,
      windowBusinessDays: false,
      windowStartDate: '2026-10-01',
      windowEndDate: '2026-10-31',
      allowGuests: true,
      maxGuests: 4,
      timeZoneMode: 'FIXED',
      fixedTimeZone: 'Asia/Kolkata',
    });
  });
});
