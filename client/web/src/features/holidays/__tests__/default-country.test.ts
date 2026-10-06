import { describe, expect, it } from 'vitest';

import { defaultCountry } from '../lib/default-country.ts';

const COUNTRIES = [
  { code: 'IN', name: 'India' },
  { code: 'US', name: 'United States' },
];

describe('defaultCountry', () => {
  it('prefers the last imported country', () => {
    expect(defaultCountry('US', COUNTRIES, 'en-IN')).toBe('US');
  });

  it("falls back to the browser's region when there is data for it", () => {
    expect(defaultCountry(null, COUNTRIES, 'en-IN')).toBe('IN');
    expect(defaultCountry(null, COUNTRIES, 'en')).toBe('US'); // en → en-Latn-US
  });

  it('leaves it empty for an unknown region or a malformed language tag', () => {
    expect(defaultCountry(null, COUNTRIES, 'fr-FR')).toBe('');
    expect(defaultCountry(null, COUNTRIES, '!!')).toBe('');
  });
});
