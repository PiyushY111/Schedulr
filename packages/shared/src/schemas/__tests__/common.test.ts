import { describe, expect, it } from 'vitest';

import { hexColor, httpsUrl, ianaTimeZone, isoDate, minuteOfDay, slug, timeRange } from '../common';

describe('common primitives', () => {
  it.each([
    ['Asia/Kolkata', true],
    ['America/New_York', true],
    ['UTC', true],
    ['EST5EDT', true],
    ['Mars/Base', false],
    ['asia/kolkata', false],
  ])('ianaTimeZone %j → %s', (zone, ok) => {
    expect(ianaTimeZone.safeParse(zone).success).toBe(ok);
  });

  it.each([
    ['2026-12-25', true],
    ['2028-02-29', true],
    ['2026-02-29', false],
    ['2026-12-5', false],
    ['25-12-2026', false],
  ])('isoDate %j → %s', (value, ok) => {
    expect(isoDate.safeParse(value).success).toBe(ok);
  });

  it('bounds minutes and ranges', () => {
    expect(minuteOfDay.safeParse(1440).success).toBe(true);
    expect(minuteOfDay.safeParse(1441).success).toBe(false);
    expect(minuteOfDay.safeParse(9.5).success).toBe(false);
    expect(timeRange.safeParse({ startMinute: 60, endMinute: 60 }).success).toBe(false);
  });

  it('normalises colours and checks slugs and https URLs', () => {
    expect(hexColor.parse('#ABCDEF')).toBe('#abcdef');
    expect(slug.safeParse('a-b-c').success).toBe(true);
    expect(slug.safeParse('a--b').success).toBe(false);
    expect(slug.safeParse('x'.repeat(61)).success).toBe(false);
    expect(httpsUrl.safeParse('https://example.com').success).toBe(true);
    expect(httpsUrl.safeParse('ftp://example.com').success).toBe(false);
  });
});
