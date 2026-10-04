import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { addDays, fromIsoUtc, MINUTE_MS, parseLocalDate } from '../../time';
import { checkBookingRules } from '../check-booking-rules';
import { applyGlobalRules } from '../stages/apply-global-rules';
import type { EngineGlobalRule, GlobalRulesContext } from '../stages/rules/types';
import type { Slot } from '../types';

import { ZONES } from './fixtures/zones';

const RUNS = { numRuns: 200 };
const QUARTER_MS = 15 * MINUTE_MS;
/** Two weeks around the 2026 northern autumn DST changes. */
const BASE = fromIsoUtc('2026-10-19T00:00:00Z');
const SPAN_QUARTERS = 14 * 24 * 4;
const BASE_DATE = parseLocalDate('2026-10-19');

const fcInterval = (maxQuarters: number) =>
  fc
    .tuple(fc.integer({ min: 0, max: SPAN_QUARTERS }), fc.integer({ min: 1, max: maxQuarters }))
    .map(([offset, length]) => ({
      start: BASE + offset * QUARTER_MS,
      end: BASE + (offset + length) * QUARTER_MS,
    }));

const fcSlots: fc.Arbitrary<Slot[]> = fc
  .array(fcInterval(8), { maxLength: 60 })
  .map((slots) => [...slots].sort((a, b) => a.start - b.start));

const fcWeekdays = fc.uniqueArray(fc.integer({ min: 1, max: 7 }), { minLength: 1, maxLength: 6 });

const fcRule: fc.Arbitrary<EngineGlobalRule> = fc.oneof(
  fc.integer({ min: 1, max: 6 }).map((limit) => ({
    type: 'MAX_MEETINGS_PER_DAY' as const,
    config: { limit },
  })),
  fc.integer({ min: 1, max: 15 }).map((limit) => ({
    type: 'MAX_MEETINGS_PER_WEEK' as const,
    config: { limit },
  })),
  fc.integer({ min: 1, max: 32 }).map((q) => ({
    type: 'MAX_MEETING_HOURS_PER_DAY' as const,
    config: { minutes: q * 15 },
  })),
  fcWeekdays.map((weekdays) => ({ type: 'MEETING_FREE_WEEKDAYS' as const, config: { weekdays } })),
  fc
    .tuple(fcWeekdays, fc.integer({ min: 0, max: 94 }), fc.integer({ min: 1, max: 16 }))
    .map(([weekdays, start, length]) => ({
      type: 'FOCUS_BLOCK' as const,
      config: {
        weekdays,
        startMinute: start * 15,
        endMinute: Math.min(1440, (start + length) * 15),
      },
    })),
  fc.integer({ min: 5, max: 240 }).map((minutes) => ({
    type: 'MIN_GAP' as const,
    config: { minutes },
  })),
);

const fcVacation = fc
  .tuple(fc.integer({ min: 0, max: 13 }), fc.integer({ min: 0, max: 4 }))
  .map(([offset, length]) => ({
    startDate: addDays(BASE_DATE, offset),
    endDate: addDays(BASE_DATE, offset + length),
  }));

const fcContext: fc.Arbitrary<GlobalRulesContext> = fc.record({
  rules: fc.array(fcRule, { maxLength: 5 }),
  ownerZone: fc.constantFrom(...ZONES),
  weekStart: fc.constantFrom(1 as const, 7 as const),
  existingBookings: fc.array(fcInterval(8), { maxLength: 20 }),
  vacations: fc.array(fcVacation, { maxLength: 1 }),
  pausedAt: fc.option(fc.constant(BASE), { freq: 10 }),
  bypassFocusBlocks: fc.boolean(),
  bufferBeforeMin: fc.constantFrom(0, 10, 30),
  bufferAfterMin: fc.constantFrom(0, 10, 30),
});

describe('applyGlobalRules properties', () => {
  it('returns a subset of its input, in order', () => {
    fc.assert(
      fc.property(fcSlots, fcContext, (slots, context) => {
        const result = applyGlobalRules(slots, context);
        let cursor = 0;
        for (const slot of result) {
          cursor = slots.indexOf(slot, cursor);
          expect(cursor).toBeGreaterThanOrEqual(0);
          cursor += 1;
        }
      }),
      RUNS,
    );
  });

  it('never offers a slot that the booking-time check refuses', () => {
    fc.assert(
      fc.property(fcSlots, fcContext, (slots, context) => {
        for (const slot of applyGlobalRules(slots, context)) {
          expect(checkBookingRules(slot, context)).toBeNull();
        }
      }),
      RUNS,
    );
  });

  it('removes exactly the slots the booking-time check refuses', () => {
    fc.assert(
      fc.property(fcSlots, fcContext, (slots, context) => {
        const kept = applyGlobalRules(slots, context);
        const allowed = slots.filter((slot) => checkBookingRules(slot, context) === null);
        expect(kept).toEqual(allowed);
      }),
      RUNS,
    );
  });

  it('does not depend on the order of the rules', () => {
    fc.assert(
      fc.property(fcSlots, fcContext, (slots, context) => {
        const reversed = { ...context, rules: [...context.rules].reverse() };
        expect(applyGlobalRules(slots, reversed)).toEqual(applyGlobalRules(slots, context));
      }),
      RUNS,
    );
  });
});
