import { describe, expect, it } from 'vitest';

import { DEFAULT_RATES, parseRates, rateFor, throttleGroup } from '../groups';
import { nextUtcDay, utcDay, warmupCap } from '../warmup';

const DAY = 86_400_000;

describe('throttle groups', () => {
  it.each([
    ['gmail.com', undefined, 'google'],
    ['googlemail.com', undefined, 'google'],
    ['acme.io', 'aspmx.l.google.com.', 'google'],
    ['outlook.com', undefined, 'microsoft'],
    ['hotmail.com', undefined, 'microsoft'],
    ['contoso.com', 'contoso-com.mail.protection.outlook.com', 'microsoft'],
    ['yahoo.com', undefined, 'yahoo'],
    ['Example.ORG', 'mx.example.org', 'domain:example.org'],
  ])('%s (MX %s) → %s', (domain, mx, group) => {
    expect(throttleGroup(domain, mx)).toBe(group);
  });

  it('rates per group, with env overrides', () => {
    expect(rateFor('google', DEFAULT_RATES)).toBe(20);
    expect(rateFor('domain:x.test', DEFAULT_RATES)).toBe(30);
    expect(parseRates('{"google":5,"yahoo":-1,"bogus":3}')).toEqual({
      ...DEFAULT_RATES,
      google: 5,
    });
    expect(parseRates(undefined)).toEqual(DEFAULT_RATES);
    expect(parseRates('null')).toEqual(DEFAULT_RATES);
  });
});

describe('warm-up', () => {
  it.each([
    [0, 50],
    [1, 100],
    [6, 3200],
    [7, null],
  ])('day %i caps at %s', (day, cap) => {
    expect(warmupCap(0, day * DAY + 1000)).toBe(cap);
  });

  it('is uncapped when warm-up never started; capped at day 0 for a clock skew', () => {
    expect(warmupCap(null, 0)).toBeNull();
    expect(warmupCap(DAY, 0)).toBe(50);
  });

  it('counts per UTC day', () => {
    expect(utcDay(Date.UTC(2026, 9, 4, 23, 59))).toBe('2026-10-04');
    expect(nextUtcDay(Date.UTC(2026, 9, 4, 23, 59))).toBe(Date.UTC(2026, 9, 5));
  });
});
