import { describe, expect, it } from 'vitest';

import { parseBookingSearch } from '../hooks/use-booking-search-params.ts';
import {
  dayHeading,
  durationsLabel,
  localeUsesHour12,
  localeWeekStart,
  locationLabels,
  monthRange,
} from '../lib/format.ts';

describe('booking format helpers', () => {
  it.each([
    [[30], '30 min'],
    [[30, 60], '30 or 60 min'],
    [[15, 30, 60], '15, 30 or 60 min'],
  ])('labels durations %j as %s', (durations, label) => {
    expect(durationsLabel(durations)).toBe(label);
  });

  it('merges the two phone kinds into one label', () => {
    expect(locationLabels(['phone_host_calls', 'phone_invitee_calls', 'google_meet'])).toEqual([
      'Phone call',
      'Google Meet',
    ]);
  });

  it.each([
    ['2026-02', '2026-02-01', '2026-02-28'],
    ['2028-02', '2028-02-01', '2028-02-29'],
    ['2026-12', '2026-12-01', '2026-12-31'],
  ])('spans the whole of %s', (month, from, to) => {
    expect(monthRange(month)).toEqual({ from, to });
  });

  it('drops the year from the slot list heading', () => {
    expect(dayHeading('2026-10-09', 'en-US')).toBe('Friday, October 9');
  });

  it('reads the 12/24-hour habit and week start of a locale', () => {
    expect(localeUsesHour12('en-US')).toBe(true);
    expect(localeUsesHour12('en-GB')).toBe(false);
    expect(localeWeekStart('en-US')).toBe('SUNDAY');
    expect(localeWeekStart('not a locale')).toBe('SUNDAY');
  });
});

describe('parseBookingSearch', () => {
  it('keeps valid values and canonicalises the slot instant', () => {
    const params = new URLSearchParams(
      'month=2026-10&date=2026-10-09&tz=Asia/Kolkata&duration=60&slot=2026-10-09T10:00:00%2B05:30&fmt=12',
    );

    expect(parseBookingSearch(params, [30, 60])).toEqual({
      month: '2026-10',
      date: '2026-10-09',
      tz: 'Asia/Kolkata',
      duration: 60,
      slot: '2026-10-09T04:30:00Z',
      fmt: '12',
    });
  });

  it('drops anything invalid', () => {
    const params = new URLSearchParams(
      'month=2026-13&date=2026-02-30&tz=Mars/Base&duration=45&slot=2026-10-09T10:00:00&fmt=13',
    );

    expect(parseBookingSearch(params, [30, 60])).toEqual({});
  });
});
