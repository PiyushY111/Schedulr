import { describe, expect, it } from 'vitest';

import {
  describeDuration,
  describeLeadTime,
  formatMeetingParts,
  formatMeetingTime,
} from '../format';

describe('formatMeetingTime', () => {
  const start = '2026-10-06T04:30:00Z';
  const end = '2026-10-06T05:00:00Z';

  it("formats the meeting in the recipient's zone with the zone's name", () => {
    expect(formatMeetingTime(start, end, 'Asia/Kolkata')).toBe(
      'Tue, 6 Oct 2026, 10:00–10:30 (India Standard Time)',
    );
  });

  it('gives a different, correct local time for another zone', () => {
    expect(formatMeetingTime(start, end, 'America/New_York')).toBe(
      'Tue, 6 Oct 2026, 00:30–01:00 (Eastern Daylight Time)',
    );
  });

  it('follows the DST change in New York (first week of November)', () => {
    const before = formatMeetingTime(
      '2026-10-30T14:00:00Z',
      '2026-10-30T14:30:00Z',
      'America/New_York',
    );
    const after = formatMeetingTime(
      '2026-11-02T14:00:00Z',
      '2026-11-02T14:30:00Z',
      'America/New_York',
    );

    expect(before).toBe('Fri, 30 Oct 2026, 10:00–10:30 (Eastern Daylight Time)');
    expect(after).toBe('Mon, 2 Nov 2026, 09:00–09:30 (Eastern Standard Time)');
  });

  it('uses the local date, which can differ from the UTC date', () => {
    expect(formatMeetingTime('2026-10-06T20:00:00Z', '2026-10-06T20:30:00Z', 'Asia/Kolkata')).toBe(
      'Wed, 7 Oct 2026, 01:30–02:00 (India Standard Time)',
    );
  });

  it('supports a 12-hour clock', () => {
    expect(formatMeetingTime(start, end, 'Asia/Kolkata', { timeFormat: 'H12' })).toBe(
      'Tue, 6 Oct 2026, 10:00 AM–10:30 AM (India Standard Time)',
    );
  });

  it('shows both dates when the meeting crosses midnight', () => {
    expect(formatMeetingTime('2026-10-06T18:00:00Z', '2026-10-06T19:00:00Z', 'Asia/Kolkata')).toBe(
      'Tue, 6 Oct 2026, 23:30 – Wed, 7 Oct 2026, 00:30 (India Standard Time)',
    );
  });

  it('refuses an invalid zone', () => {
    expect(() => formatMeetingTime(start, end, 'Mars/Olympus')).toThrow();
  });
});

describe('describeLeadTime', () => {
  it.each([
    [10_080, 'in 7 days'],
    [1440, 'in 24 hours'],
    [120, 'in 2 hours'],
    [60, 'in 1 hour'],
    [90, 'in 90 minutes'],
    [15, 'in 15 minutes'],
    [1, 'in 1 minute'],
  ])('%i minutes → %s', (minutes, text) => {
    expect(describeLeadTime(minutes)).toBe(text);
  });
});

describe('formatMeetingParts', () => {
  it('splits the meeting into date, time and zone name for template variables', () => {
    expect(
      formatMeetingParts('2026-10-06T04:30:00Z', '2026-10-06T05:00:00Z', 'Asia/Kolkata'),
    ).toEqual({ date: 'Tue, 6 Oct 2026', time: '10:00–10:30', zoneName: 'India Standard Time' });
  });

  it('honours the 12-hour format', () => {
    expect(
      formatMeetingParts('2026-10-06T04:30:00Z', '2026-10-06T05:00:00Z', 'Asia/Kolkata', {
        timeFormat: 'H12',
      }).time,
    ).toBe('10:00 AM–10:30 AM');
  });

  it('names both days when the meeting crosses local midnight', () => {
    expect(
      formatMeetingParts('2026-10-06T18:00:00Z', '2026-10-06T19:00:00Z', 'Asia/Kolkata'),
    ).toEqual({
      date: 'Tue, 6 Oct 2026',
      time: '23:30 – Wed, 7 Oct 2026, 00:30',
      zoneName: 'India Standard Time',
    });
  });
});

describe('describeDuration', () => {
  it.each([
    [15, '15 minutes'],
    [1, '1 minute'],
    [60, '1 hour'],
    [90, '1 hour 30 minutes'],
    [120, '2 hours'],
    [1440, '24 hours'],
  ])('%i minutes → %s', (minutes, text) => {
    expect(describeDuration(minutes)).toBe(text);
  });
});
