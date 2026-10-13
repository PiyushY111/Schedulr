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

  // The editor shows these verbatim, so none may be Zod's developer wording.
  const ZOD_WORDING = /expected|received|Invalid input|Unrecognized key|Too (small|big)/i;
  const invalidInputs = [
    ...matrix.filter((row) => !row.valid).map((row) => [row.name, row.input] as const),
    ['an emptied number field', { minNoticeMin: Number.NaN }],
    ['an emptied limit', { dailyLimit: Number.NaN }],
    ['a fractional buffer', { bufferBeforeMin: 7.5 }],
    [
      'a negative reschedule notice',
      { reschedulePolicy: { ...valid.reschedulePolicy, rescheduleMinNoticeMin: -1 } },
    ],
    ['FIXED without a zone', { timeZone: { mode: 'FIXED' } }],
    ['INVITEE with a zone', { timeZone: { mode: 'INVITEE', zone: 'Asia/Kolkata' } }],
    ['a range with empty dates', { window: { type: 'RANGE', start: '', end: '' } }],
  ] as const;

  it.each(invalidInputs)('gives a sentence for people for %s', (_name, input) => {
    const result = eventSettingsSchema.safeParse({ ...valid, ...input });

    expect(result.success).toBe(false);
    for (const issue of result.error?.issues ?? []) expect(issue.message).not.toMatch(ZOD_WORDING);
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

describe('follow-up settings (Phase 10 M3)', () => {
  it('is required (PUT replaces every setting)', () => {
    const { followUp: _omitted, ...withoutFollowUp } = valid;

    expect(eventSettingsSchema.safeParse(withoutFollowUp).success).toBe(false);
  });

  it('maps to and from the follow-up columns', () => {
    const settings = eventSettingsSchema.parse({
      ...valid,
      followUp: {
        enabled: true,
        offsetMin: 30,
        feedback: { mode: 'EXTERNAL', url: 'https://forms.example.com/x' },
      },
    });

    expect(toSettingsRow(settings)).toMatchObject({
      followUpEnabled: true,
      followUpOffsetMin: 30,
      feedbackMode: 'EXTERNAL',
      feedbackUrl: 'https://forms.example.com/x',
    });
    expect(fromSettingsRow(toSettingsRow(settings))).toEqual(settings);
  });

  it('reads a built-in row as built-in, ignoring a leftover URL', () => {
    const row = toSettingsRow(eventSettingsSchema.parse(valid));

    expect(fromSettingsRow({ ...row, feedbackUrl: 'https://old.example.com' }).followUp).toEqual({
      enabled: false,
      offsetMin: 60,
      feedback: { mode: 'BUILTIN' },
    });
  });
});
