import { describe, expect, it } from 'vitest';

import { DAY_MS, localDayBounds, parseLocalDate, parseZone, toIsoUtc } from '../../time';
import { computeSlots } from '../compute-slots';
import { groupByLocalDate } from '../group-by-local-date';
import type { EngineInput, WeeklyRule } from '../types';

import { everyDay, settings } from './fixtures/settings';
import { at, starts } from './helpers';

/** One host-local day of slots, with `now` a week earlier. */
function dayOfSlots(zoneName: string, day: string, rules: WeeklyRule[]) {
  const zone = parseZone(zoneName);
  const range = localDayBounds(parseLocalDate(day), zone);
  const input: EngineInput = {
    now: range.start - 7 * DAY_MS,
    range,
    hostZone: zone,
    weeklyRules: rules,
    overrides: [],
    busy: [],
    existingBookingStarts: [],
    settings: settings(),
  };
  return computeSlots(input);
}

describe('DST tables: Mon–Sun 09:00–17:00 and 00:00–24:00, 30-minute slots', () => {
  it.each([
    ['Asia/Kolkata', '2026-03-08', '2026-03-08T03:30:00Z', 48],
    ['America/New_York', '2026-03-07', '2026-03-07T14:00:00Z', 48],
    ['America/New_York', '2026-03-08', '2026-03-08T13:00:00Z', 46],
    ['America/New_York', '2026-11-01', '2026-11-01T14:00:00Z', 50],
    ['Europe/London', '2026-03-29', '2026-03-29T08:00:00Z', 46],
    ['Europe/London', '2026-10-25', '2026-10-25T09:00:00Z', 50],
    ['Australia/Sydney', '2026-04-05', '2026-04-04T23:00:00Z', 50],
    ['Australia/Sydney', '2026-10-04', '2026-10-03T22:00:00Z', 46],
  ])('%s %s: 16 slots from %s; %i over the whole day', (zone, day, first, wholeDay) => {
    const working = dayOfSlots(zone, day, everyDay(540, 1020));
    const allDay = dayOfSlots(zone, day, everyDay(0, 1440));

    expect(working).toHaveLength(16);
    expect(toIsoUtc(working[0]?.start ?? 0)).toBe(first);
    expect(allDay).toHaveLength(wholeDay);
  });

  it('offers both 01:30s on the New York fall-back day', () => {
    const slots = starts(dayOfSlots('America/New_York', '2026-11-01', everyDay(30, 150)));

    expect(slots).toContain('2026-11-01T05:30:00Z');
    expect(slots).toContain('2026-11-01T06:30:00Z');
  });

  it('never starts a slot in the New York gap', () => {
    const slots = starts(dayOfSlots('America/New_York', '2026-03-08', everyDay(0, 1440)));

    // 01:30 EST (06:30Z) is followed directly by 03:00 EDT (07:00Z).
    const at0630 = slots.indexOf('2026-03-08T06:30:00Z');

    expect(slots[at0630 + 1]).toBe('2026-03-08T07:00:00Z');
  });
});

describe('invitee-zone grouping', () => {
  const ZONES = ['Asia/Kolkata', 'America/New_York', 'Europe/London', 'Australia/Sydney'].map(
    parseZone,
  );

  it.each(ZONES)('a %s host offers the same instants to every invitee zone', (host) => {
    const slots = computeSlots({
      now: at('2026-09-28T00:00:00Z'),
      range: { start: at('2026-10-04T00:00:00Z'), end: at('2026-10-07T00:00:00Z') },
      hostZone: host,
      weeklyRules: everyDay(540, 1020),
      overrides: [],
      busy: [],
      existingBookingStarts: [],
      settings: settings(),
    });
    const instantsFor = (invitee: (typeof ZONES)[number]) =>
      groupByLocalDate(slots, invitee).flatMap((day) => starts(day.slots));

    for (const invitee of ZONES) expect(instantsFor(invitee)).toEqual(starts(slots));
  });

  it('only the dates change: one Kolkata morning spans two New York dates', () => {
    const [kolkata, newYork] = [parseZone('Asia/Kolkata'), parseZone('America/New_York')];
    const slots = computeSlots({
      now: at('2026-09-28T00:00:00Z'),
      range: { start: at('2026-10-04T18:30:00Z'), end: at('2026-10-05T18:30:00Z') }, // Mon 10-05 IST
      hostZone: kolkata,
      weeklyRules: everyDay(540, 600), // 09:00–10:00 IST = 03:30–04:30Z
      overrides: [],
      busy: [],
      existingBookingStarts: [],
      settings: settings(),
    });

    expect(groupByLocalDate(slots, kolkata).map((d) => d.date)).toEqual(['2026-10-05']);
    // 03:30Z is 23:30 EDT on 10-04; 04:00Z is 00:00 EDT on 10-05.
    expect(groupByLocalDate(slots, newYork).map((d) => d.date)).toEqual([
      '2026-10-04',
      '2026-10-05',
    ]);
  });
});
