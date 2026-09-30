import { afterEach, describe, expect, it, vi } from 'vitest';

import { detectBrowserZone } from '../detect';
import { InvalidZoneError } from '../errors';
import { isValidZone, listZones, parseZone, zoneOffsetLabel } from '../zone';

describe('isValidZone / parseZone', () => {
  it.each([
    'Asia/Kolkata',
    'UTC',
    'Etc/UTC',
    'America/Argentina/Buenos_Aires',
    'America/Port-au-Prince',
  ])('accepts %s', (zone) => {
    expect(isValidZone(zone)).toBe(true);
    expect(parseZone(zone)).toBe(zone);
  });

  it.each(['Mars/Base', '', 'GMT+5', 'UTC+5', 'asia/kolkata', 'Asia/Kolkata '])(
    'rejects "%s"',
    (zone) => {
      expect(isValidZone(zone)).toBe(false);
      expect(() => parseZone(zone)).toThrow(InvalidZoneError);
    },
  );
});

describe('listZones', () => {
  const JAN = Date.UTC(2026, 0, 15);
  const JUL = Date.UTC(2026, 6, 15);

  it('computes offsets at the given instant', () => {
    const newYork = (now: number) => listZones(now).find((z) => z.zone === 'America/New_York');

    expect(newYork(JAN)).toMatchObject({ offsetMinutes: -300, offsetLabel: 'GMT-05:00' });
    expect(newYork(JUL)).toMatchObject({ offsetMinutes: -240, offsetLabel: 'GMT-04:00' });
  });

  it('includes UTC, labels by region and sorts by offset then name', () => {
    const zones = listZones(JAN);

    expect(zones.find((z) => z.zone === 'UTC')).toMatchObject({ offsetLabel: 'GMT+00:00' });
    expect(zones.find((z) => z.zone === 'America/New_York')?.label).toBe('America / New York');
    const keys = zones.map((z) => [z.offsetMinutes, z.zone] as const);
    const sorted = [...keys].sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
    expect(keys).toEqual(sorted);
  });

  it('lists current names instead of the old ICU ids Intl reports', () => {
    const zones = new Set(listZones(JAN).map((z) => z.zone));

    expect(zones).toContain('Asia/Kolkata');
    expect(zones).toContain('Europe/Kyiv');
    expect(zones).not.toContain('Asia/Calcutta');
    expect(zones).not.toContain('Europe/Kiev');
  });

  it('formats half-hour and negative offsets', () => {
    expect(zoneOffsetLabel(330)).toBe('GMT+05:30');
    expect(zoneOffsetLabel(-570)).toBe('GMT-09:30');
  });
});

describe('detectBrowserZone', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the browser zone when it is valid', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      timeZone: 'Europe/Berlin',
    } as Intl.ResolvedDateTimeFormatOptions);

    expect(detectBrowserZone()).toBe('Europe/Berlin');
  });

  it('falls back to UTC when Intl has no zone', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      timeZone: undefined,
    } as unknown as Intl.ResolvedDateTimeFormatOptions);

    expect(detectBrowserZone()).toBe('UTC');
  });
});
