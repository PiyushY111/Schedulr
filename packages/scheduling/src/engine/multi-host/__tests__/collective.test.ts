import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { contains, overlaps } from '../../../intervals';
import type { Interval } from '../../../intervals';
import { DAY_MS, fromIsoUtc, MINUTE_MS } from '../../../time';
import { ZONES } from '../../__tests__/fixtures/zones';
import { at, KOLKATA, NY, span, starts, UTC } from '../../__tests__/helpers';
import { computeSlots, freeTime } from '../../compute-slots';
import { EngineInputError } from '../../errors';
import type { EngineInput, WeeklyRule } from '../../types';
import { computeCollectiveSlots } from '../collective';

const SETTINGS: EngineInput['settings'] = {
  durationMin: 30,
  slotStepMin: 30,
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

/** A host: their own zone, hours and busy time; the event's settings and window. */
const host = (overrides: Partial<EngineInput> = {}): EngineInput => ({
  now: at('2026-10-01T00:00:00Z'),
  range: span('2026-10-05T00:00:00Z', '2026-10-06T00:00:00Z'),
  hostZone: NY,
  weeklyRules: allWeek(540, 1020), // 09:00–17:00
  overrides: [],
  busy: [],
  existingBookingStarts: [],
  settings: SETTINGS,
  ...overrides,
});

// New York 09–17 (EDT, 13:00–21:00Z) and Kolkata 18:00–23:00 (12:30–17:30Z) on Mon 2026-10-05.
const NEW_YORK = host();
const KOLKATA_EVENINGS = host({ hostZone: KOLKATA, weeklyRules: allWeek(1080, 1380) });

describe('computeCollectiveSlots: hand-written tables', () => {
  it('offers only the hours every host works, each in their own zone', () => {
    const slots = computeCollectiveSlots({ hosts: [NEW_YORK, KOLKATA_EVENINGS] });

    expect(starts(slots)).toEqual([
      '2026-10-05T13:00:00Z',
      '2026-10-05T13:30:00Z',
      '2026-10-05T14:00:00Z',
      '2026-10-05T14:30:00Z',
      '2026-10-05T15:00:00Z',
      '2026-10-05T15:30:00Z',
      '2026-10-05T16:00:00Z',
      '2026-10-05T16:30:00Z',
      '2026-10-05T17:00:00Z',
    ]);
  });

  it('follows the New York DST change: the overlap shrinks by an hour the week after', () => {
    const range = span('2026-11-02T00:00:00Z', '2026-11-03T00:00:00Z'); // Mon after fall back
    const hosts = [
      { ...NEW_YORK, range },
      { ...KOLKATA_EVENINGS, range },
    ];

    const slots = computeCollectiveSlots({ hosts });

    // New York is now EST (14:00–22:00Z); Kolkata has no DST (12:30–17:30Z).
    expect(starts(slots)[0]).toBe('2026-11-02T14:00:00Z');
    expect(starts(slots).at(-1)).toBe('2026-11-02T17:00:00Z');
    expect(slots).toHaveLength(7);
  });

  it('drops a slot when one host is busy, and gets it back without that host', () => {
    const busyKolkata = {
      ...KOLKATA_EVENINGS,
      busy: [span('2026-10-05T15:00:00Z', '2026-10-05T15:30:00Z')],
    };

    const both = starts(computeCollectiveSlots({ hosts: [NEW_YORK, busyKolkata] }));
    const organizerOnly = starts(computeCollectiveSlots({ hosts: [NEW_YORK] }));

    expect(both).not.toContain('2026-10-05T15:00:00Z');
    expect(organizerOnly).toContain('2026-10-05T15:00:00Z');
  });

  it("pads every host's busy time by the event's buffers", () => {
    const settings = { ...SETTINGS, bufferBeforeMin: 15, bufferAfterMin: 15 };
    const busyKolkata = {
      ...KOLKATA_EVENINGS,
      settings,
      busy: [span('2026-10-05T15:00:00Z', '2026-10-05T15:30:00Z')],
    };

    const slots = starts(
      computeCollectiveSlots({ hosts: [{ ...NEW_YORK, settings }, busyKolkata] }),
    );

    expect(slots).not.toContain('2026-10-05T14:30:00Z');
    expect(slots).not.toContain('2026-10-05T15:30:00Z');
    expect(slots).toContain('2026-10-05T16:00:00Z');
  });

  it("hides a day when any host's daily cap (their own global rule) is reached", () => {
    const cappedKolkata: EngineInput = {
      ...KOLKATA_EVENINGS,
      globalRules: {
        rules: [{ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 1 } }],
        ownerZone: KOLKATA,
        weekStart: 1,
        existingBookings: [span('2026-10-05T05:00:00Z', '2026-10-05T05:30:00Z')],
        vacations: [],
        pausedAt: null,
        bypassFocusBlocks: false,
        bufferBeforeMin: 0,
        bufferAfterMin: 0,
      },
    };

    expect(computeCollectiveSlots({ hosts: [NEW_YORK, cappedKolkata] })).toEqual([]);
    expect(computeCollectiveSlots({ hosts: [NEW_YORK, KOLKATA_EVENINGS] })).not.toEqual([]);
  });

  it('applies notice, window, step and event limits once, in the organizer zone', () => {
    const settings = { ...SETTINGS, minNoticeMin: 60, dailyLimit: 1 };
    const now = at('2026-10-05T14:10:00Z');
    const organizer = { ...NEW_YORK, settings, now };
    const other = { ...KOLKATA_EVENINGS, settings, now };

    const fresh = starts(computeCollectiveSlots({ hosts: [organizer, other] }));
    const capped = computeCollectiveSlots({
      hosts: [{ ...organizer, existingBookingStarts: [at('2026-10-05T18:00:00Z')] }, other],
    });

    expect(fresh[0]).toBe('2026-10-05T15:30:00Z');
    expect(capped).toEqual([]);
  });

  it('is the single-host engine when there is one host', () => {
    const busy = { ...NEW_YORK, busy: [span('2026-10-05T15:00:00Z', '2026-10-05T16:00:00Z')] };

    expect(computeCollectiveSlots({ hosts: [busy] })).toEqual(computeSlots(busy));
  });

  it('offers nothing when any host has no hours, or the event pauses for a host', () => {
    const noHours = { ...KOLKATA_EVENINGS, weeklyRules: [] };
    const paused: EngineInput = {
      ...KOLKATA_EVENINGS,
      globalRules: {
        rules: [],
        ownerZone: KOLKATA,
        weekStart: 1,
        existingBookings: [],
        vacations: [],
        pausedAt: at('2026-10-01T00:00:00Z'),
        bypassFocusBlocks: false,
        bufferBeforeMin: 0,
        bufferAfterMin: 0,
      },
    };

    expect(computeCollectiveSlots({ hosts: [NEW_YORK, noHours] })).toEqual([]);
    expect(computeCollectiveSlots({ hosts: [NEW_YORK, paused] })).toEqual([]);
    expect(computeCollectiveSlots({ hosts: [] })).toEqual([]);
  });

  it('refuses group seats (collective + seats is out of scope)', () => {
    const seated = { ...NEW_YORK, seats: { seatLimit: 3, sessions: [] } };

    expect(() => computeCollectiveSlots({ hosts: [seated, KOLKATA_EVENINGS] })).toThrow(
      EngineInputError,
    );
  });
});

// ── Properties ─────────────────────────────────────────────────────────────────────────────────

const RUNS = { numRuns: 200 };
const BASE = fromIsoUtc('2026-10-26T00:00:00Z'); // the London / New York DST weeks

const fcRules = fc.array(
  fc
    .tuple(
      fc.constantFrom(1, 2, 3, 4, 5, 6, 7 as const),
      fc.integer({ min: 0, max: 46 }),
      fc.integer({ min: 2, max: 20 }),
    )
    .map(([weekday, start, length]) => ({
      weekday,
      startMinute: start * 30,
      endMinute: Math.min(1440, (start + length) * 30),
    })),
  { minLength: 1, maxLength: 8 },
);

const fcBusy = fc.array(
  fc
    .tuple(fc.integer({ min: 0, max: 14 * 48 }), fc.integer({ min: 1, max: 8 }))
    .map(([start, length]) => ({
      start: BASE + start * 30 * MINUTE_MS,
      end: BASE + (start + length) * 30 * MINUTE_MS,
    })),
  { maxLength: 10 },
);

const fcHost = fc
  .record({ zone: fc.constantFrom(...ZONES, UTC), rules: fcRules, busy: fcBusy })
  .map(({ zone, rules, busy }): EngineInput =>
    host({
      now: BASE - DAY_MS,
      range: { start: BASE, end: BASE + 14 * DAY_MS },
      hostZone: zone,
      weeklyRules: rules,
      busy,
      settings: { ...SETTINGS, bufferBeforeMin: 10, bufferAfterMin: 5 },
    }),
  );

const fcHosts = fc.array(fcHost, { minLength: 2, maxLength: 4 });

describe('computeCollectiveSlots: properties', () => {
  it("never offers a slot outside any host's free time", () => {
    fc.assert(
      fc.property(fcHosts, (hosts) => {
        const free = hosts.map((input) => freeTime(input));
        for (const slot of computeCollectiveSlots({ hosts })) {
          for (const list of free) {
            expect(list.some((window: Interval) => contains(window, slot))).toBe(true);
          }
        }
      }),
      RUNS,
    );
  });

  it('never offers overlapping slots (step = duration), sorted by start', () => {
    fc.assert(
      fc.property(fcHosts, (hosts) => {
        const slots = computeCollectiveSlots({ hosts });
        for (let i = 1; i < slots.length; i += 1) {
          const [previous, current] = [slots[i - 1], slots[i]];
          if (previous === undefined || current === undefined) continue;
          expect(current.start).toBeGreaterThan(previous.start);
          expect(overlaps(previous, current)).toBe(false);
        }
      }),
      RUNS,
    );
  });

  it('does not depend on the order of the non-organizer hosts', () => {
    fc.assert(
      fc.property(fcHosts, (hosts) => {
        const [organizer, ...others] = hosts;
        if (organizer === undefined) return;
        const reversed = [organizer, ...[...others].reverse()];
        expect(computeCollectiveSlots({ hosts: reversed })).toEqual(
          computeCollectiveSlots({ hosts }),
        );
      }),
      RUNS,
    );
  });

  it('only removes slots as hosts are added', () => {
    fc.assert(
      fc.property(fcHosts, (hosts) => {
        const fewer = new Set(starts(computeCollectiveSlots({ hosts: hosts.slice(0, -1) })));
        for (const start of starts(computeCollectiveSlots({ hosts }))) {
          expect(fewer.has(start)).toBe(true);
        }
      }),
      RUNS,
    );
  });
});
