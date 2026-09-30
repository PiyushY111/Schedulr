import { describe, expect, it } from 'vitest';

import { applyLimits } from '../stages/apply-limits';
import type { Slot } from '../types';

import { at, KOLKATA, starts, UTC } from './helpers';

/** One 30-minute slot at 10:00 UTC on each date. */
const slotsOn = (...dates: string[]): Slot[] =>
  dates.map((d) => ({ start: at(`${d}T10:00:00Z`), end: at(`${d}T10:30:00Z`) }));

describe('applyLimits', () => {
  it('drops every slot of a day that already has dailyLimit bookings', () => {
    const slots = [...slotsOn('2026-10-05', '2026-10-06', '2026-10-07')];
    const booked = [at('2026-10-06T08:00:00Z'), at('2026-10-06T15:00:00Z')];

    const result = applyLimits(
      slots,
      booked,
      { dailyLimit: 2, weeklyLimit: null, weekStart: 1 },
      UTC,
    );

    expect(starts(result)).toEqual(['2026-10-05T10:00:00Z', '2026-10-07T10:00:00Z']);
  });

  it('counts the weekly limit in the host week, so the week start matters', () => {
    // Sunday 2026-10-04 booked twice; slots on Sat 10-03, Sun 10-04 and Mon 10-05.
    const slots = slotsOn('2026-10-03', '2026-10-04', '2026-10-05');
    const booked = [at('2026-10-04T08:00:00Z'), at('2026-10-04T09:00:00Z')];
    const limits = { dailyLimit: null, weeklyLimit: 2 };

    const mondayWeeks = applyLimits(slots, booked, { ...limits, weekStart: 1 }, UTC);
    const sundayWeeks = applyLimits(slots, booked, { ...limits, weekStart: 7 }, UTC);

    // Mon-start: Sat+Sun are one full week, Mon is a new one. Sun-start: Sat is last week.
    expect(starts(mondayWeeks)).toEqual(['2026-10-05T10:00:00Z']);
    expect(starts(sundayWeeks)).toEqual(['2026-10-03T10:00:00Z']);
  });

  it('counts by the host-local day, not the UTC date', () => {
    // 20:00Z on 10-05 is 01:30 on 10-06 in Kolkata.
    const slots = [
      { start: at('2026-10-05T05:00:00Z'), end: at('2026-10-05T05:30:00Z') }, // 10-05 local
      { start: at('2026-10-06T05:00:00Z'), end: at('2026-10-06T05:30:00Z') }, // 10-06 local
    ];

    const result = applyLimits(
      slots,
      [at('2026-10-05T20:00:00Z')],
      { dailyLimit: 1, weeklyLimit: null, weekStart: 1 },
      KOLKATA,
    );

    expect(starts(result)).toEqual(['2026-10-05T05:00:00Z']);
  });

  it('with no limits returns the slots unchanged', () => {
    const slots = slotsOn('2026-10-05');

    expect(
      applyLimits(
        slots,
        [at('2026-10-05T01:00:00Z')],
        { dailyLimit: null, weeklyLimit: null, weekStart: 1 },
        UTC,
      ),
    ).toEqual(slots);
  });
});
