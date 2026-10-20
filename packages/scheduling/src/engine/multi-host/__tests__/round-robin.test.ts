import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { contains } from '../../../intervals';
import { DAY_MS, fromIsoUtc, MINUTE_MS } from '../../../time';
import { ZONES } from '../../__tests__/fixtures/zones';
import { at, KOLKATA, NY, span, starts, UTC } from '../../__tests__/helpers';
import { computeSlots, freeTime } from '../../compute-slots';
import { EngineInputError } from '../../errors';
import type { EngineInput, WeeklyRule } from '../../types';
import { computeCollectiveSlots } from '../collective';
import { computeRoundRobinSlots } from '../round-robin';

const SETTINGS: EngineInput['settings'] = {
  durationMin: 60,
  slotStepMin: 60,
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
  minNoticeMin: 0,
  window: { type: 'indefinite' },
  dailyLimit: null,
  weeklyLimit: null,
  weekStart: 1,
};
const allWeek = (startMinute: number, endMinute: number): WeeklyRule[] =>
  ([1, 2, 3, 4, 5, 6, 7] as const).map((weekday) => ({ weekday, startMinute, endMinute }));
const input = (overrides: Partial<EngineInput> = {}): EngineInput => ({
  now: at('2026-10-01T00:00:00Z'),
  range: span('2026-10-05T00:00:00Z', '2026-10-06T00:00:00Z'),
  hostZone: UTC,
  weeklyRules: allWeek(540, 720), // 09–12 UTC
  overrides: [],
  busy: [],
  existingBookingStarts: [],
  settings: SETTINGS,
  ...overrides,
});

const MORNINGS = { hostId: 'a', input: input() };
// 13:00–16:00 UTC.
const AFTERNOONS = { hostId: 'b', input: input({ weeklyRules: allWeek(780, 960) }) };

describe('computeRoundRobinSlots', () => {
  it('offers the union of the hosts, each slot naming who can take it', () => {
    const slots = computeRoundRobinSlots({ hosts: [MORNINGS, AFTERNOONS] });

    expect(slots.map((slot) => [new Date(slot.start).toISOString(), slot.hostIds])).toEqual([
      ['2026-10-05T09:00:00.000Z', ['a']],
      ['2026-10-05T10:00:00.000Z', ['a']],
      ['2026-10-05T11:00:00.000Z', ['a']],
      ['2026-10-05T13:00:00.000Z', ['b']],
      ['2026-10-05T14:00:00.000Z', ['b']],
      ['2026-10-05T15:00:00.000Z', ['b']],
    ]);
  });

  it('lists every free host when they overlap, and drops a busy one', () => {
    const both = {
      hostId: 'b',
      input: input({ busy: [span('2026-10-05T10:00:00Z', '2026-10-05T11:00:00Z')] }),
    };

    const slots = computeRoundRobinSlots({ hosts: [MORNINGS, both] });

    expect(slots.map((slot) => slot.hostIds)).toEqual([['a', 'b'], ['a'], ['a', 'b']]);
  });

  it('keeps a slot while anyone is free; gone when everyone is busy', () => {
    const busy = [span('2026-10-05T10:00:00Z', '2026-10-05T11:00:00Z')];
    const hosts = [
      { hostId: 'a', input: input({ busy }) },
      { hostId: 'b', input: input({ busy }) },
    ];

    expect(starts(computeRoundRobinSlots({ hosts }))).toEqual([
      '2026-10-05T09:00:00Z',
      '2026-10-05T11:00:00Z',
    ]);
  });

  it("counts every host's bookings of the event toward the event's daily limit", () => {
    const settings = { ...SETTINGS, dailyLimit: 2 };
    const hosts = [
      {
        hostId: 'a',
        input: input({ settings, existingBookingStarts: [at('2026-10-05T20:00:00Z')] }),
      },
      {
        hostId: 'b',
        input: input({
          settings,
          weeklyRules: allWeek(780, 960),
          existingBookingStarts: [at('2026-10-05T21:00:00Z')],
        }),
      },
    ];

    expect(computeRoundRobinSlots({ hosts })).toEqual([]);
  });

  it('leaves out a host whose own rules refuse the slot (their daily cap)', () => {
    const capped = {
      hostId: 'b',
      input: input({
        globalRules: {
          rules: [{ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 1 } }],
          ownerZone: UTC,
          weekStart: 1,
          existingBookings: [span('2026-10-05T05:00:00Z', '2026-10-05T06:00:00Z')],
          vacations: [],
          pausedAt: null,
          bypassFocusBlocks: false,
          bufferBeforeMin: 0,
          bufferAfterMin: 0,
        },
      }),
    };

    const slots = computeRoundRobinSlots({ hosts: [MORNINGS, capped] });

    expect(slots.every((slot) => slot.hostIds.join() === 'a')).toBe(true);
  });

  it('expands each host in their own zone', () => {
    const newYork = { hostId: 'ny', input: input({ hostZone: NY }) }; // 13:00–16:00Z (EDT)
    const kolkata = {
      hostId: 'in',
      input: input({ hostZone: KOLKATA, weeklyRules: allWeek(870, 990) }),
    };

    const slots = computeRoundRobinSlots({ hosts: [newYork, kolkata] });

    expect(starts(slots)).toEqual([
      '2026-10-05T09:00:00Z',
      '2026-10-05T10:00:00Z',
      '2026-10-05T13:00:00Z',
      '2026-10-05T14:00:00Z',
      '2026-10-05T15:00:00Z',
    ]);
  });

  it('is the single-host engine for one host, and refuses seats', () => {
    expect(
      computeRoundRobinSlots({ hosts: [MORNINGS] }).map(({ hostIds: _ids, ...slot }) => slot),
    ).toEqual(computeSlots(MORNINGS.input));
    expect(() =>
      computeRoundRobinSlots({
        hosts: [{ hostId: 'a', input: input({ seats: { seatLimit: 2, sessions: [] } }) }],
      }),
    ).toThrow(EngineInputError);
    expect(computeRoundRobinSlots({ hosts: [] })).toEqual([]);
  });
});

const BASE = fromIsoUtc('2026-10-26T00:00:00Z');
const fcHost = fc
  .record({
    zone: fc.constantFrom(...ZONES),
    start: fc.integer({ min: 0, max: 40 }),
    length: fc.integer({ min: 2, max: 16 }),
    busy: fc.array(fc.tuple(fc.integer({ min: 0, max: 7 * 48 }), fc.integer({ min: 1, max: 6 })), {
      maxLength: 8,
    }),
  })
  .map(({ zone, start, length, busy }) =>
    input({
      now: BASE - DAY_MS,
      range: { start: BASE, end: BASE + 7 * DAY_MS },
      hostZone: zone,
      weeklyRules: allWeek(start * 30, Math.min(1440, (start + length) * 30)),
      busy: busy.map(([s, l]) => ({
        start: BASE + s * 30 * MINUTE_MS,
        end: BASE + (s + l) * 30 * MINUTE_MS,
      })),
      settings: { ...SETTINGS, durationMin: 30, slotStepMin: 30 },
    }),
  );

describe('computeRoundRobinSlots: properties', () => {
  it("every listed host's free time covers the slot", () => {
    fc.assert(
      fc.property(fc.array(fcHost, { minLength: 1, maxLength: 4 }), (inputs) => {
        const hosts = inputs.map((hostInput, index) => ({
          hostId: String(index),
          input: hostInput,
        }));
        // Once per host, not per slot: a week of slots × hosts recomputing it times out in CI.
        const freeByHost = inputs.map((hostInput) => freeTime(hostInput));
        for (const slot of computeRoundRobinSlots({ hosts })) {
          expect(slot.hostIds.length).toBeGreaterThan(0);
          for (const id of slot.hostIds) {
            const free = freeByHost[Number(id)] ?? [];
            expect(free.some((window) => contains(window, slot))).toBe(true);
          }
        }
      }),
      { numRuns: 150 },
    );
  });

  it('offers at least every collective slot (union ⊇ intersection)', () => {
    fc.assert(
      fc.property(fc.array(fcHost, { minLength: 2, maxLength: 3 }), (inputs) => {
        const union = new Set(
          starts(
            computeRoundRobinSlots({
              hosts: inputs.map((hostInput, index) => ({
                hostId: String(index),
                input: hostInput,
              })),
            }),
          ),
        );
        for (const start of starts(computeCollectiveSlots({ hosts: inputs }))) {
          expect(union.has(start)).toBe(true);
        }
      }),
      { numRuns: 150 },
    );
  });
});
