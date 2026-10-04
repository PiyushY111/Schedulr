import { describe, expect, it } from 'vitest';

import { MINUTE_MS, parseLocalDate, parseZone, toIsoUtc, wallTimeToUtc } from '../../time';
import type { IanaZone } from '../../time';
import { checkBookingRules } from '../check-booking-rules';
import { applyGlobalRules } from '../stages/apply-global-rules';
import { focusIntervalOn } from '../stages/rules/focus-blocks';
import type { EngineGlobalRule, GlobalRulesContext } from '../stages/rules/types';
import type { Slot } from '../types';

import { at, KOLKATA, NY, starts, SYDNEY, UTC } from './helpers';

const LONDON = parseZone('Europe/London');

const context = (overrides: Partial<GlobalRulesContext> = {}): GlobalRulesContext => ({
  rules: [],
  ownerZone: UTC,
  weekStart: 1,
  existingBookings: [],
  vacations: [],
  pausedAt: null,
  bypassFocusBlocks: false,
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
  ...overrides,
});

/** A slot starting at a wall-clock time in `zone`. */
const localSlot = (date: string, hhmm: string, zone: IanaZone, minutes = 30): Slot => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const start = wallTimeToUtc(parseLocalDate(date), h * 60 + m, zone, 'start');
  return { start, end: start + minutes * MINUTE_MS };
};

const utcSlot = (iso: string, minutes = 30): Slot => ({
  start: at(iso),
  end: at(iso) + minutes * MINUTE_MS,
});

const booking = (iso: string, minutes = 30) => utcSlot(iso, minutes);

const rule = (value: EngineGlobalRule) => value;

describe('applyGlobalRules', () => {
  it('without rules, vacations or pause returns the slots unchanged', () => {
    const slots = [utcSlot('2026-10-05T10:00:00Z'), utcSlot('2026-10-06T10:00:00Z')];

    expect(applyGlobalRules(slots, context())).toEqual(slots);
  });

  describe('pause', () => {
    it('offers nothing while bookings are paused', () => {
      const slots = [utcSlot('2026-10-05T10:00:00Z')];

      expect(applyGlobalRules(slots, context({ pausedAt: at('2026-10-01T00:00:00Z') }))).toEqual(
        [],
      );
    });
  });

  describe('vacations', () => {
    it('hides every slot on an owner-local vacation date, both ends inclusive', () => {
      const slots = ['2026-10-04', '2026-10-05', '2026-10-07', '2026-10-08'].map((d) =>
        utcSlot(`${d}T10:00:00Z`),
      );
      const vacations = [
        { startDate: parseLocalDate('2026-10-05'), endDate: parseLocalDate('2026-10-07') },
      ];

      expect(starts(applyGlobalRules(slots, context({ vacations })))).toEqual([
        '2026-10-04T10:00:00Z',
        '2026-10-08T10:00:00Z',
      ]);
    });

    it('a vacation ending 2027-03-31 in Sydney still hides 23:30 Sydney on that date', () => {
      const late = localSlot('2027-03-31', '23:30', SYDNEY, 15);
      const nextMorning = localSlot('2027-04-01', '09:00', SYDNEY);
      const vacations = [
        { startDate: parseLocalDate('2027-03-20'), endDate: parseLocalDate('2027-03-31') },
      ];

      const result = applyGlobalRules(
        [late, nextMorning],
        context({ ownerZone: SYDNEY, vacations }),
      );

      // 23:30 Sydney on 03-31 is 12:30Z the same day: a UTC reading would get the date right
      // only by accident; the owner-local date is what counts.
      expect(result).toEqual([nextMorning]);
    });
  });

  describe('meeting-free weekdays', () => {
    it('removes slots starting on a listed owner-local weekday', () => {
      // 2026-10-07 is a Wednesday (3).
      const slots = [utcSlot('2026-10-06T10:00:00Z'), utcSlot('2026-10-07T10:00:00Z')];
      const rules = [rule({ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [3] } })];

      expect(starts(applyGlobalRules(slots, context({ rules })))).toEqual(['2026-10-06T10:00:00Z']);
    });

    it('uses the owner zone for the weekday', () => {
      // Tue 2026-10-06 20:00Z is already Wednesday 01:30 in Kolkata.
      const slots = [utcSlot('2026-10-06T20:00:00Z')];
      const rules = [rule({ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [3] } })];

      expect(applyGlobalRules(slots, context({ rules, ownerZone: KOLKATA }))).toEqual([]);
      expect(applyGlobalRules(slots, context({ rules, ownerZone: UTC }))).toEqual(slots);
    });
  });

  describe('focus blocks', () => {
    const focus = rule({
      type: 'FOCUS_BLOCK',
      config: { weekdays: [1, 2, 3, 4, 5, 6, 7], startMinute: 540, endMinute: 660 },
    });

    it('removes slots overlapping the block and keeps touching ones', () => {
      const slots = ['08:30', '09:00', '10:45', '11:00'].map((t) =>
        localSlot('2026-10-05', t, UTC),
      );

      const result = applyGlobalRules(slots, context({ rules: [focus] }));

      expect(starts(result)).toEqual(['2026-10-05T08:30:00Z', '2026-10-05T11:00:00Z']);
    });

    it('only applies on listed weekdays', () => {
      const mondays = rule({
        type: 'FOCUS_BLOCK',
        config: { weekdays: [1], startMinute: 540, endMinute: 660 },
      });
      // Monday 10-05 and Tuesday 10-06 at 09:30.
      const slots = [localSlot('2026-10-05', '09:30', UTC), localSlot('2026-10-06', '09:30', UTC)];

      expect(starts(applyGlobalRules(slots, context({ rules: [mondays] })))).toEqual([
        '2026-10-06T09:30:00Z',
      ]);
    });

    it('is bypassed for secret event types', () => {
      const slots = [localSlot('2026-10-05', '09:30', UTC)];

      expect(applyGlobalRules(slots, context({ rules: [focus], bypassFocusBlocks: true }))).toEqual(
        slots,
      );
    });

    // 09:00–11:00 local stays 09:00–11:00 local on and around each zone's DST change.
    it.each([
      [KOLKATA, '2026-03-08', '2026-03-08T03:30:00Z', '2026-03-08T05:30:00Z'],
      [NY, '2026-03-07', '2026-03-07T14:00:00Z', '2026-03-07T16:00:00Z'],
      [NY, '2026-03-08', '2026-03-08T13:00:00Z', '2026-03-08T15:00:00Z'],
      [NY, '2026-11-01', '2026-11-01T14:00:00Z', '2026-11-01T16:00:00Z'],
      [LONDON, '2026-03-28', '2026-03-28T09:00:00Z', '2026-03-28T11:00:00Z'],
      [LONDON, '2026-03-29', '2026-03-29T08:00:00Z', '2026-03-29T10:00:00Z'],
      [LONDON, '2026-10-25', '2026-10-25T09:00:00Z', '2026-10-25T11:00:00Z'],
      [SYDNEY, '2026-04-04', '2026-04-03T22:00:00Z', '2026-04-04T00:00:00Z'],
      [SYDNEY, '2026-04-05', '2026-04-04T23:00:00Z', '2026-04-05T01:00:00Z'],
      [SYDNEY, '2026-10-04', '2026-10-03T22:00:00Z', '2026-10-04T00:00:00Z'],
    ])('%s on %s covers %s → %s', (zone, date, start, end) => {
      const interval = focusIntervalOn(focus.config as never, parseLocalDate(date), zone);

      expect(interval && [toIsoUtc(interval.start), toIsoUtc(interval.end)]).toEqual([start, end]);
      const inside = localSlot(date, '10:00', zone);
      const after = localSlot(date, '11:00', zone);
      expect(
        applyGlobalRules([inside, after], context({ rules: [focus], ownerZone: zone })),
      ).toEqual([after]);
    });
  });

  describe('minimum gap', () => {
    it('keeps the gap on both sides of existing bookings', () => {
      const existing = [booking('2026-10-05T10:00:00Z', 60)]; // 10:00–11:00
      const rules = [rule({ type: 'MIN_GAP', config: { minutes: 15 } })];
      const slots = ['09:15', '09:30', '11:00', '11:15'].map((t) =>
        localSlot('2026-10-05', t, UTC),
      );

      const result = applyGlobalRules(slots, context({ rules, existingBookings: existing }));

      // 09:15–09:45 ends 15 min before; 09:30 ends at 10:00 (no gap); 11:00 starts at the end.
      expect(starts(result)).toEqual(['2026-10-05T09:15:00Z', '2026-10-05T11:15:00Z']);
    });

    it('takes the larger of buffer and gap, not their sum', () => {
      const existing = [booking('2026-10-05T10:00:00Z', 60)];
      const rules = [rule({ type: 'MIN_GAP', config: { minutes: 15 } })];
      const slots = ['11:15', '11:30', '11:45'].map((t) => localSlot('2026-10-05', t, UTC));

      const result = applyGlobalRules(
        slots,
        context({ rules, existingBookings: existing, bufferBeforeMin: 30 }),
      );

      // Effective gap before the slot = max(30, 15) = 30 → 11:30 is the first allowed start.
      expect(starts(result)).toEqual(['2026-10-05T11:30:00Z', '2026-10-05T11:45:00Z']);
    });

    it('finds a long earlier booking that still overlaps', () => {
      const existing = [booking('2026-10-05T06:00:00Z', 8 * 60), booking('2026-10-05T07:00:00Z')];
      const rules = [rule({ type: 'MIN_GAP', config: { minutes: 10 } })];

      expect(
        applyGlobalRules(
          [utcSlot('2026-10-05T13:55:00Z', 15)],
          context({ rules, existingBookings: existing }),
        ),
      ).toEqual([]);
    });
  });

  describe('max meeting hours per day', () => {
    it('removes slots that would take the day past the limit', () => {
      // 90 minutes booked; limit 120 → a 30-min slot fits, a 60-min one does not.
      const existing = [booking('2026-10-05T08:00:00Z', 90)];
      const rules = [rule({ type: 'MAX_MEETING_HOURS_PER_DAY', config: { minutes: 120 } })];
      const thirty = utcSlot('2026-10-05T14:00:00Z', 30);
      const sixty = utcSlot('2026-10-05T15:00:00Z', 60);
      const otherDay = utcSlot('2026-10-06T15:00:00Z', 60);

      const result = applyGlobalRules(
        [thirty, sixty, otherDay],
        context({ rules, existingBookings: existing }),
      );

      expect(result).toEqual([thirty, otherDay]);
    });
  });

  describe('max meetings per day', () => {
    it('hides a day with `limit` bookings, counted by owner-local start day', () => {
      // 19:00Z on 10-05 is 00:30 on 10-06 in Kolkata.
      const existing = [booking('2026-10-05T19:00:00Z'), booking('2026-10-06T05:00:00Z')];
      const rules = [rule({ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 2 } })];
      const slots = [
        localSlot('2026-10-05', '10:00', KOLKATA),
        localSlot('2026-10-06', '15:00', KOLKATA),
      ];

      const result = applyGlobalRules(
        slots,
        context({ rules, existingBookings: existing, ownerZone: KOLKATA }),
      );

      expect(result).toEqual([slots[0]]);
    });
  });

  describe('max meetings per week', () => {
    it("respects the owner's week start (Monday vs Sunday)", () => {
      // Two bookings on Sunday 2026-10-04; slots on Sat 10-03, Sun 10-04, Mon 10-05.
      const existing = [booking('2026-10-04T08:00:00Z'), booking('2026-10-04T09:00:00Z')];
      const rules = [rule({ type: 'MAX_MEETINGS_PER_WEEK', config: { limit: 2 } })];
      const slots = ['2026-10-03', '2026-10-04', '2026-10-05'].map((d) =>
        utcSlot(`${d}T12:00:00Z`),
      );

      const monday = applyGlobalRules(slots, context({ rules, existingBookings: existing }));
      const sunday = applyGlobalRules(
        slots,
        context({ rules, existingBookings: existing, weekStart: 7 }),
      );

      expect(starts(monday)).toEqual(['2026-10-05T12:00:00Z']);
      expect(starts(sunday)).toEqual(['2026-10-03T12:00:00Z']);
    });
  });
});

describe('checkBookingRules', () => {
  it('returns null for an allowed candidate', () => {
    expect(checkBookingRules(utcSlot('2026-10-05T10:00:00Z'), context())).toBeNull();
  });

  it('names pause and vacation before any rule', () => {
    const rules = [rule({ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 1 } })];
    const candidate = utcSlot('2026-10-05T10:00:00Z');
    const vacations = [
      { startDate: parseLocalDate('2026-10-05'), endDate: parseLocalDate('2026-10-05') },
    ];

    expect(checkBookingRules(candidate, context({ rules, pausedAt: 1 }))).toBe('PAUSED');
    expect(checkBookingRules(candidate, context({ rules, vacations }))).toBe('VACATION');
  });

  it('names the first rule broken, cheapest first, whatever the stored order', () => {
    const candidate = utcSlot('2026-10-07T10:00:00Z'); // Wednesday
    const existing = [booking('2026-10-07T08:00:00Z')];
    const rules = [
      rule({ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 1 } }),
      rule({ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [3] } }),
    ];

    expect(checkBookingRules(candidate, context({ rules, existingBookings: existing }))).toBe(
      'MEETING_FREE_WEEKDAYS',
    );
    expect(
      checkBookingRules(
        utcSlot('2026-10-06T10:00:00Z'),
        context({ rules, existingBookings: [booking('2026-10-06T08:00:00Z')] }),
      ),
    ).toBe('MAX_MEETINGS_PER_DAY');
  });

  it('ignores focus blocks when bypassed', () => {
    const rules = [
      rule({ type: 'FOCUS_BLOCK', config: { weekdays: [1], startMinute: 540, endMinute: 660 } }),
    ];
    const candidate = localSlot('2026-10-05', '09:30', UTC);

    expect(checkBookingRules(candidate, context({ rules }))).toBe('FOCUS_BLOCK');
    expect(checkBookingRules(candidate, context({ rules, bypassFocusBlocks: true }))).toBeNull();
  });
});
