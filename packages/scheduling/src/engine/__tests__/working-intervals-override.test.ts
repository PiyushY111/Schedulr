import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { contains, normalize } from '../../intervals';
import type { Interval } from '../../intervals';
import { MINUTE_MS } from '../../time';
import { computeSlots } from '../compute-slots';
import { engineInputSchema } from '../schemas';
import type { EngineInput } from '../types';

import { at, span, starts, UTC } from './helpers';

/**
 * Phase 11 M3: one-off meetings use hand-picked windows as the working hours. Every other stage
 * (busy, buffers, notice, step, limits, owner rules) still runs; the engine stays pure.
 */

const BASE: EngineInput = {
  now: at('2026-10-01T12:00:00Z'),
  range: span('2026-10-05T00:00:00Z', '2026-10-08T00:00:00Z'),
  hostZone: UTC,
  // Mon–Fri 09–17: ignored once windows are given.
  weeklyRules: [1, 2, 3, 4, 5].map((weekday) => ({
    weekday: weekday as 1,
    startMinute: 540,
    endMinute: 1020,
  })),
  overrides: [],
  busy: [],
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

describe('workingIntervalsOverride', () => {
  it('offers slots only inside the windows, even outside the weekly hours', () => {
    const slots = computeSlots({
      ...BASE,
      workingIntervalsOverride: [
        span('2026-10-05T07:00:00Z', '2026-10-05T08:00:00Z'),
        span('2026-10-06T10:00:00Z', '2026-10-06T11:00:00Z'),
      ],
    });

    expect(starts(slots)).toEqual([
      '2026-10-05T07:00:00Z',
      '2026-10-05T07:30:00Z',
      '2026-10-06T10:00:00Z',
      '2026-10-06T10:30:00Z',
    ]);
  });

  it('still subtracts busy time inside a window', () => {
    const slots = computeSlots({
      ...BASE,
      busy: [span('2026-10-05T07:30:00Z', '2026-10-05T08:00:00Z')],
      workingIntervalsOverride: [span('2026-10-05T07:00:00Z', '2026-10-05T08:00:00Z')],
    });

    expect(starts(slots)).toEqual(['2026-10-05T07:00:00Z']);
  });

  it('offers nothing for empty windows, and clamps windows to the requested range', () => {
    expect(computeSlots({ ...BASE, workingIntervalsOverride: [] })).toEqual([]);
    expect(
      starts(
        computeSlots({
          ...BASE,
          workingIntervalsOverride: [span('2026-10-07T23:00:00Z', '2026-10-08T01:00:00Z')],
        }),
      ),
    ).toEqual(['2026-10-07T23:00:00Z', '2026-10-07T23:30:00Z']);
  });

  it('is accepted by the input schema', () => {
    expect(() =>
      engineInputSchema.parse({
        ...BASE,
        workingIntervalsOverride: [span('2026-10-05T07:00:00Z', '2026-10-05T08:00:00Z')],
      }),
    ).not.toThrow();
  });

  it('always keeps slots inside the override intervals (property)', () => {
    const day = span('2026-10-05T00:00:00Z', '2026-10-08T00:00:00Z');
    const fcWindow = fc
      .tuple(fc.integer({ min: 0, max: 280 }), fc.integer({ min: 1, max: 24 }))
      .map(([start, length]): Interval => ({
        start: day.start + start * 15 * MINUTE_MS,
        end: day.start + (start + length) * 15 * MINUTE_MS,
      }));

    fc.assert(
      fc.property(
        fc.array(fcWindow, { maxLength: 6 }),
        fc.constantFrom(15, 30, 45, 60),
        fc.constantFrom(5, 15, 30),
        (windows, durationMin, slotStepMin) => {
          const slots = computeSlots({
            ...BASE,
            settings: { ...BASE.settings, durationMin, slotStepMin },
            workingIntervalsOverride: windows,
          });
          // Touching or overlapping windows are one stretch of working time.
          const merged = normalize(windows);
          return slots.every((slot) => merged.some((window) => contains(window, slot)));
        },
      ),
      { numRuns: 300 },
    );
  });
});
