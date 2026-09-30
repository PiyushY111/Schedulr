import { describe, expect, it } from 'vitest';

import { parseLocalDate } from '../calendar';
import { formatDayHeading, formatSlotTime } from '../format';
import { parseZone } from '../zone';

describe('formatSlotTime', () => {
  it.each([
    ['2026-10-05T13:00:00Z', 'America/New_York', true, '9:00 AM'],
    ['2026-10-05T13:00:00Z', 'Asia/Kolkata', false, '18:30'],
    ['2026-10-05T04:05:00Z', 'UTC', false, '04:05'],
    ['2026-10-05T12:00:00Z', 'UTC', true, '12:00 PM'],
  ])('%s in %s (12 h: %s) → %s', (iso, zone, hour12, expected) => {
    expect(formatSlotTime(iso, parseZone(zone), hour12)).toBe(expected);
  });
});

describe('formatDayHeading', () => {
  it('names the weekday and the day of a date, whatever the runtime zone', () => {
    expect(formatDayHeading(parseLocalDate('2026-10-05'), 'en-US')).toBe('Mon, Oct 5');
    expect(formatDayHeading(parseLocalDate('2026-10-05'), 'en-GB')).toBe('Mon 5 Oct');
  });
});
