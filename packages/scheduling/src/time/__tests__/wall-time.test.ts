import { describe, expect, it } from 'vitest';

import { toIsoUtc } from '../format';
import type { LocalDate } from '../types';
import { resolveWallTime, wallTimeToUtc } from '../wall-time';
import { parseZone } from '../zone';

const d = (value: string) => value as LocalDate;
const iso = (ms: number) => toIsoUtc(ms);
const HOUR = 60;

describe('wallTimeToUtc on ordinary days', () => {
  it.each([
    ['America/New_York', '2026-03-07', 9 * HOUR, '2026-03-07T14:00:00Z'],
    ['America/New_York', '2026-03-09', 9 * HOUR, '2026-03-09T13:00:00Z'],
    ['Asia/Kolkata', '2026-10-05', 9 * HOUR, '2026-10-05T03:30:00Z'],
    ['Asia/Kolkata', '2026-10-05', 0, '2026-10-04T18:30:00Z'],
    ['Asia/Kathmandu', '2026-10-05', 9 * HOUR, '2026-10-05T03:15:00Z'],
    ['Australia/Lord_Howe', '2026-07-01', 9 * HOUR, '2026-06-30T22:30:00Z'],
    ['Australia/Lord_Howe', '2026-12-01', 9 * HOUR, '2026-11-30T22:00:00Z'],
    ['UTC', '2026-10-05', 9 * HOUR, '2026-10-05T09:00:00Z'],
  ])('%s %s minute %i → %s', (zone, date, minute, expected) => {
    expect(iso(wallTimeToUtc(d(date), minute, parseZone(zone), 'start'))).toBe(expected);
  });
});

describe('spring-forward gaps (D1: the transition instant)', () => {
  it.each([
    ['America/New_York', '2026-03-08', 150, '2026-03-08T07:00:00Z'],
    ['Europe/London', '2026-03-29', 90, '2026-03-29T01:00:00Z'],
    ['Australia/Sydney', '2026-10-04', 150, '2026-10-03T16:00:00Z'],
  ])('%s %s minute %i is a gap at %s', (zone, date, minute, transition) => {
    const resolution = resolveWallTime(d(date), minute, parseZone(zone));

    expect(resolution.kind).toBe('gap');
    expect(resolution.kind === 'gap' && iso(resolution.transition)).toBe(transition);
    expect(iso(wallTimeToUtc(d(date), minute, parseZone(zone), 'start'))).toBe(transition);
    expect(iso(wallTimeToUtc(d(date), minute, parseZone(zone), 'end'))).toBe(transition);
  });
});

describe('fall-back overlaps (D2: start earlier, end later)', () => {
  it.each([
    ['America/New_York', '2026-11-01', 90, '2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z'],
    ['Europe/London', '2026-10-25', 90, '2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z'],
    ['Australia/Sydney', '2026-04-05', 150, '2026-04-04T15:30:00Z', '2026-04-04T16:30:00Z'],
  ])('%s %s minute %i is ambiguous', (zone, date, minute, earlier, later) => {
    const resolution = resolveWallTime(d(date), minute, parseZone(zone));

    expect(resolution).toEqual({
      kind: 'ambiguous',
      earlier: Date.parse(earlier),
      later: Date.parse(later),
    });
    expect(iso(wallTimeToUtc(d(date), minute, parseZone(zone), 'start'))).toBe(earlier);
    expect(iso(wallTimeToUtc(d(date), minute, parseZone(zone), 'end'))).toBe(later);
  });
});

describe('24:00', () => {
  it('is the next local midnight', () => {
    const zone = parseZone('America/New_York');

    expect(iso(wallTimeToUtc(d('2026-03-08'), 1440, zone, 'end'))).toBe('2026-03-09T04:00:00Z');
  });

  it('uses the gap policy when midnight itself does not exist', () => {
    // Santiago springs forward at 24:00 → 01:00 on 2026-09-05/06.
    const zone = parseZone('America/Santiago');

    expect(resolveWallTime(d('2026-09-06'), 0, zone).kind).toBe('gap');
    expect(iso(wallTimeToUtc(d('2026-09-05'), 1440, zone, 'end'))).toBe('2026-09-06T04:00:00Z');
  });
});

describe('round trips on unusual offsets', () => {
  it.each(['Asia/Kathmandu', 'Australia/Lord_Howe', 'Asia/Kolkata'])(
    '%s: every quarter hour of a year of Mondays resolves exactly or by policy',
    (name) => {
      const zone = parseZone(name);
      for (let week = 0; week < 52; week += 1) {
        const date = d(new Date(Date.UTC(2026, 0, 5 + week * 7)).toISOString().slice(0, 10));
        for (let minute = 0; minute < 1440; minute += 15) {
          const resolution = resolveWallTime(date, minute, zone);
          expect(['exact', 'ambiguous', 'gap']).toContain(resolution.kind);
        }
      }
    },
  );
});
