import { describe, expect, it } from 'vitest';

import { computeSlots } from '../compute-slots';
import { EngineInputError } from '../errors';
import { groupByLocalDate } from '../group-by-local-date';
import { engineInputSchema } from '../schemas';
import type { EngineInput } from '../types';

import { at, date, KOLKATA, NY, span, starts } from './helpers';

/** New York host, week of Mon 2026-10-05 (EDT, −4). */
const INPUT: EngineInput = {
  now: at('2026-10-04T12:00:00Z'),
  range: span('2026-10-05T00:00:00Z', '2026-10-10T00:00:00Z'),
  hostZone: NY,
  weeklyRules: [
    { weekday: 1, startMinute: 540, endMinute: 720 }, // Mon 09–12 → 13:00–16:00Z
    { weekday: 3, startMinute: 840, endMinute: 960 }, // Wed 14–16 → 18:00–20:00Z
  ],
  overrides: [
    {
      date: date('2026-10-06'),
      unavailable: false,
      ranges: [{ startMinute: 600, endMinute: 660 }],
    },
  ],
  busy: [span('2026-10-05T14:00:00Z', '2026-10-05T14:30:00Z')],
  existingBookingStarts: [],
  settings: {
    durationMin: 30,
    slotStepMin: 30,
    bufferBeforeMin: 0,
    bufferAfterMin: 0,
    minNoticeMin: 0,
    window: { type: 'indefinite' },
    dailyLimit: null,
    weeklyLimit: null,
    weekStart: 1,
  },
};

describe('computeSlots', () => {
  it('runs every stage end to end (golden list)', () => {
    expect(starts(computeSlots(INPUT))).toEqual([
      '2026-10-05T13:00:00Z',
      '2026-10-05T13:30:00Z',
      '2026-10-05T14:30:00Z',
      '2026-10-05T15:00:00Z',
      '2026-10-05T15:30:00Z',
      '2026-10-06T14:00:00Z',
      '2026-10-06T14:30:00Z',
      '2026-10-07T18:00:00Z',
      '2026-10-07T18:30:00Z',
      '2026-10-07T19:00:00Z',
      '2026-10-07T19:30:00Z',
    ]);
  });

  it('treats busy time the same whatever produced it (Phase 11 M1: holds are just more busy)', () => {
    // A calendar block, an (already padded) booking and a tentative hold, unmerged and unsorted:
    // the engine only sees intervals, and the new meeting's buffers widen each one alike.
    const mixed: EngineInput = {
      ...INPUT,
      busy: [
        span('2026-10-05T15:00:00Z', '2026-10-05T15:30:00Z'), // a hold
        span('2026-10-05T14:00:00Z', '2026-10-05T14:30:00Z'), // a booking
        span('2026-10-05T14:15:00Z', '2026-10-05T14:20:00Z'), // a calendar block inside it
      ],
      settings: { ...INPUT.settings, bufferBeforeMin: 0, bufferAfterMin: 10 },
    };

    const monday = starts(computeSlots(mixed)).filter((iso) => iso.startsWith('2026-10-05'));

    // 13:30 ends at 14:00, but its 10-minute after-buffer reaches the booking; 14:30 likewise
    // reaches the hold. Only 13:00 and 15:30 stay.
    expect(monday).toEqual(['2026-10-05T13:00:00Z', '2026-10-05T15:30:00Z']);
  });

  it('applies notice and limits in the pipeline', () => {
    const slots = computeSlots({
      ...INPUT,
      now: at('2026-10-05T15:00:00Z'),
      existingBookingStarts: [at('2026-10-06T16:00:00Z')],
      settings: { ...INPUT.settings, minNoticeMin: 30, dailyLimit: 1 },
    });

    expect(starts(slots)).toEqual([
      '2026-10-05T15:30:00Z',
      '2026-10-07T18:00:00Z',
      '2026-10-07T18:30:00Z',
      '2026-10-07T19:00:00Z',
      '2026-10-07T19:30:00Z',
    ]);
  });

  it.each([
    ['no rules and no override hours', { weeklyRules: [], overrides: [] }],
    ['an empty range', { range: span('2026-10-05T00:00:00Z', '2026-10-05T00:00:00Z') }],
    ['a zero duration', { settings: { ...INPUT.settings, durationMin: 0 } }],
  ])('returns [] for %s', (_name, patch) => {
    expect(computeSlots({ ...INPUT, ...patch })).toEqual([]);
  });

  it('still books override hours when there are no weekly rules', () => {
    expect(computeSlots({ ...INPUT, weeklyRules: [] })).toHaveLength(2);
  });

  it.each([
    ['a range over 62 days', { range: span('2026-10-01T00:00:00Z', '2026-12-03T00:00:00Z') }],
    ['a step under 5 minutes', { settings: { ...INPUT.settings, slotStepMin: 4 } }],
  ])('refuses %s', (_name, patch) => {
    expect(() => computeSlots({ ...INPUT, ...patch })).toThrow(EngineInputError);
  });
});

describe('groupByLocalDate', () => {
  it('puts late New York slots on the next date for a Kolkata invitee', () => {
    // Mon 15:00 EDT = 19:00Z = Tue 00:30 IST.
    const slots = [
      { start: at('2026-10-05T18:00:00Z'), end: at('2026-10-05T18:30:00Z') }, // 23:30 IST Mon
      { start: at('2026-10-05T19:00:00Z'), end: at('2026-10-05T19:30:00Z') }, // 00:30 IST Tue
    ];

    const days = groupByLocalDate(slots, KOLKATA);

    expect(days.map((d) => [d.date, starts(d.slots)])).toEqual([
      ['2026-10-05', ['2026-10-05T18:00:00Z']],
      ['2026-10-06', ['2026-10-05T19:00:00Z']],
    ]);
  });

  it('returns no days for no slots', () => {
    expect(groupByLocalDate([], KOLKATA)).toEqual([]);
  });
});

describe('engineInputSchema', () => {
  it('accepts the fixture and rejects an invalid zone or rule', () => {
    expect(engineInputSchema.safeParse(INPUT).success).toBe(true);
    expect(engineInputSchema.safeParse({ ...INPUT, hostZone: 'Mars/Base' }).success).toBe(false);
    expect(
      engineInputSchema.safeParse({
        ...INPUT,
        weeklyRules: [{ weekday: 8, startMinute: 0, endMinute: 60 }],
      }).success,
    ).toBe(false);
  });
});
