import { describe, expect, it } from 'vitest';

import { DEFAULT_RATES, parseRates, rateFor, throttleGroup } from '../groups';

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
