import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { contains, overlaps, pad } from '../../intervals';
import type { Interval } from '../../intervals';
import { addDays, DAY_MS, fromIsoUtc, localDateOf, MINUTE_MS, startOfLocalWeek } from '../../time';
import type { EpochMs, IanaZone, LocalDate } from '../../time';
import { computeSlots } from '../compute-slots';
import { windowBounds } from '../stages/apply-notice-and-window';
import { applyOverrides } from '../stages/apply-overrides';
import { expandWorkingHours } from '../stages/expand-working-hours';
import type { BookingWindow, EngineInput, Slot, WeeklyRule } from '../types';

import { TRANSITIONS_2026, ZONES } from './fixtures/zones';

const RUNS = { numRuns: 300 };
const QUARTER = 15;

// ── Arbitraries ────────────────────────────────────────────────────────────────────────────────

/** A 15-minute-aligned local range, start < end, within the day (end may be 24:00). */
const fcMinuteRange = fc
  .tuple(fc.integer({ min: 0, max: 95 }), fc.integer({ min: 1, max: 96 }))
  .filter(([a, b]) => a < b)
  .map(([a, b]) => ({ startMinute: a * QUARTER, endMinute: b * QUARTER }));

const fcRules: fc.Arbitrary<WeeklyRule[]> = fc.array(
  fc
    .tuple(fc.constantFrom(1, 2, 3, 4, 5, 6, 7 as const), fcMinuteRange)
    .map(([weekday, range]) => ({ weekday, ...range })),
  { minLength: 1, maxLength: 10 },
);

/** `now` within ±3 days of a 2026 transition. */
const fcNow = fc
  .tuple(fc.constantFrom(...TRANSITIONS_2026), fc.integer({ min: -3 * 24 * 60, max: 3 * 24 * 60 }))
  .map(([transition, minutes]) => fromIsoUtc(transition) + minutes * MINUTE_MS);

const fcWindow = (zone: IanaZone, now: EpochMs): fc.Arbitrary<BookingWindow> => {
  const today = localDateOf(now, zone);
  // Weighted towards open windows so most inputs still produce slots to check.
  return fc.oneof(
    { arbitrary: fc.constant({ type: 'indefinite' as const }), weight: 3 },
    fc.record({
      type: fc.constant('rolling' as const),
      days: fc.integer({ min: 1, max: 30 }),
      businessDaysOnly: fc.boolean(),
    }),
    fc
      .tuple(fc.integer({ min: -2, max: 6 }), fc.integer({ min: 0, max: 6 }))
      .map(([offset, length]) => ({
        type: 'range' as const,
        start: addDays(today, offset),
        end: addDays(today, offset + length),
      })),
  );
};

const fcInstantIn = (range: Interval) => fc.integer({ min: range.start, max: range.end });

const fcInput: fc.Arbitrary<EngineInput> = fc
  .tuple(
    fc.constantFrom(...ZONES),
    fcNow,
    fc.integer({ min: -1, max: 2 }),
    fc.integer({ min: 2, max: 8 }),
  )
  .chain(([zone, now, startDay, days]) => {
    const range = { start: now + startDay * DAY_MS, end: now + (startDay + days) * DAY_MS };
    const busyRange = { start: range.start - DAY_MS, end: range.end + DAY_MS };
    const dates: LocalDate[] = Array.from({ length: days + 2 }, (_, i) =>
      addDays(localDateOf(range.start, zone), i - 1),
    );
    return fc.record({
      now: fc.constant(now),
      range: fc.constant(range),
      hostZone: fc.constant(zone),
      weeklyRules: fcRules,
      overrides: fc.uniqueArray(
        fc.record({
          date: fc.constantFrom(...dates),
          unavailable: fc.boolean(),
          ranges: fc.array(fcMinuteRange, { maxLength: 2 }),
        }),
        { maxLength: 3, selector: (o) => o.date },
      ),
      busy: fc.array(
        fc
          .tuple(fcInstantIn(busyRange), fc.integer({ min: 1, max: 240 }))
          .map(([start, minutes]) => ({
            start,
            end: start + minutes * MINUTE_MS,
          })),
        { maxLength: 6 },
      ),
      existingBookingStarts: fc.array(fcInstantIn(busyRange), { maxLength: 6 }),
      settings: fc.record({
        durationMin: fc.constantFrom(15, 30, 45, 60, 90),
        slotStepMin: fc.constantFrom(5, 10, 15, 30, 60),
        bufferBeforeMin: fc.integer({ min: 0, max: 60 }),
        bufferAfterMin: fc.integer({ min: 0, max: 60 }),
        minNoticeMin: fc.integer({ min: 0, max: 2880 }),
        window: fcWindow(zone, now),
        dailyLimit: fc.option(fc.integer({ min: 1, max: 3 }), { nil: null }),
        weeklyLimit: fc.option(fc.integer({ min: 1, max: 5 }), { nil: null }),
        weekStart: fc.constantFrom(1 as const, 7 as const),
      }),
    });
  });

// ── Independent checks ─────────────────────────────────────────────────────────────────────────

/** Minutes after local midnight on the wall clock, read with Intl (not the engine's own code). */
function localMinuteOf(instant: EpochMs, zone: IanaZone): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return part('hour') * 60 + part('minute');
}

const countBy = (starts: readonly EpochMs[], key: (s: EpochMs) => string) =>
  starts.reduce((m, s) => m.set(key(s), (m.get(key(s)) ?? 0) + 1), new Map<string, number>());

const startsOf = (slots: readonly Slot[]) => slots.map((s) => s.start);

describe('computeSlots properties', () => {
  it('generates inputs that mostly produce slots (so the properties are not vacuous)', () => {
    const samples = fc.sample(fcInput, { numRuns: 300, seed: 42 });
    const withSlots = samples.filter((input) => computeSlots(input).length > 0).length;
    const onDstDays = samples.filter((input) => computeSlots(input).length > 20).length;

    expect(withSlots / samples.length).toBeGreaterThan(0.5);
    expect(onDstDays).toBeGreaterThan(0);
  });

  it('slots are sorted, unique, and never overlap when the step is at least the duration', () => {
    fc.assert(
      fc.property(fcInput, (input) => {
        const slots = computeSlots(input);
        const starts = startsOf(slots);
        expect(starts).toEqual([...starts].sort((a, b) => a - b));
        expect(new Set(starts).size).toBe(starts.length);
        if (input.settings.slotStepMin >= input.settings.durationMin) {
          slots.forEach((slot, i) => {
            const next = slots[i + 1];
            if (next) expect(overlaps(slot, next)).toBe(false);
          });
        }
      }),
      RUNS,
    );
  });

  it('every slot lasts exactly the duration and sits inside availability after overrides', () => {
    fc.assert(
      fc.property(fcInput, (input) => {
        const { hostZone: zone, range } = input;
        const available = applyOverrides(
          expandWorkingHours(input.weeklyRules, zone, range),
          input.overrides,
          zone,
        );
        for (const slot of computeSlots(input)) {
          expect(slot.end - slot.start).toBe(input.settings.durationMin * MINUTE_MS);
          expect(available.some((hours) => contains(hours, slot))).toBe(true);
        }
      }),
      RUNS,
    );
  });

  it('no slot meets busy time widened by the buffers (D7)', () => {
    fc.assert(
      fc.property(fcInput, (input) => {
        const { bufferBeforeMin, bufferAfterMin } = input.settings;
        const blocked = input.busy.map((b) =>
          pad(b, bufferAfterMin * MINUTE_MS, bufferBeforeMin * MINUTE_MS),
        );
        for (const slot of computeSlots(input)) {
          expect(blocked.some((b) => overlaps(b, slot))).toBe(false);
        }
      }),
      RUNS,
    );
  });

  it('respects the requested range, the minimum notice and the booking window', () => {
    fc.assert(
      fc.property(fcInput, (input) => {
        const { now, range, settings, hostZone } = input;
        const window = windowBounds(now, settings.window, hostZone);
        for (const slot of computeSlots(input)) {
          expect(contains(range, slot)).toBe(true);
          expect(slot.start).toBeGreaterThanOrEqual(now + settings.minNoticeMin * MINUTE_MS);
          expect(slot.start).toBeGreaterThanOrEqual(window.start);
          expect(slot.end).toBeLessThanOrEqual(window.end);
        }
      }),
      RUNS,
    );
  });

  it('shows no slots on a host day or week that is already at its limit', () => {
    fc.assert(
      fc.property(fcInput, (input) => {
        const { hostZone: zone, settings } = input;
        const day = (s: EpochMs) => localDateOf(s, zone);
        const week = (s: EpochMs) => startOfLocalWeek(day(s), settings.weekStart);
        const perDay = countBy(input.existingBookingStarts, day);
        const perWeek = countBy(input.existingBookingStarts, week);
        for (const slot of computeSlots(input)) {
          if (settings.dailyLimit !== null)
            expect(perDay.get(day(slot.start)) ?? 0).toBeLessThan(settings.dailyLimit);
          if (settings.weeklyLimit !== null)
            expect(perWeek.get(week(slot.start)) ?? 0).toBeLessThan(settings.weeklyLimit);
        }
      }),
      RUNS,
    );
  });

  it('every slot starts on the host-local step grid', () => {
    fc.assert(
      fc.property(fcInput, (input) => {
        for (const slot of computeSlots(input)) {
          expect(localMinuteOf(slot.start, input.hostZone) % input.settings.slotStepMin).toBe(0);
        }
      }),
      RUNS,
    );
  });

  it('adding busy time never adds slots', () => {
    fc.assert(
      fc.property(
        fcInput,
        fc.integer({ min: 0, max: 8 * 24 * 60 }),
        fc.integer({ min: 1, max: 480 }),
        (input, offset, minutes) => {
          const start = input.range.start + offset * MINUTE_MS;
          const busier = {
            ...input,
            busy: [...input.busy, { start, end: start + minutes * MINUTE_MS }],
          };
          const before = new Set(startsOf(computeSlots(input)));
          for (const s of startsOf(computeSlots(busier))) expect(before.has(s)).toBe(true);
        },
      ),
      RUNS,
    );
  });

  it('widening the range never removes a slot inside the old range', () => {
    fc.assert(
      fc.property(
        fcInput,
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 3 }),
        (input, earlier, later) => {
          const wider = {
            ...input,
            range: {
              start: input.range.start - earlier * DAY_MS,
              end: input.range.end + later * DAY_MS,
            },
          };
          const after = new Set(startsOf(computeSlots(wider)));
          for (const s of startsOf(computeSlots(input))) expect(after.has(s)).toBe(true);
        },
      ),
      RUNS,
    );
  });
});
