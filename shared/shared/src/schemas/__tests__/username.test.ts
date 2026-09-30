import { describe, expect, it } from 'vitest';

import { usernameSchema } from '../username';

describe('usernameSchema', () => {
  it('trims and lowercases before validating', () => {
    expect(usernameSchema.parse('  Jane-Doe ')).toBe('jane-doe');
  });

  it.each(['abc', 'a-b', 'a1b2c3', 'x'.repeat(30)])('accepts %j', (username) => {
    expect(usernameSchema.safeParse(username).success).toBe(true);
  });

  it.each([
    ['too short', 'ab'],
    ['too long', 'x'.repeat(31)],
    ['leading hyphen', '-abc'],
    ['trailing hyphen', 'abc-'],
    ['double hyphen', 'a--b'],
    ['underscore', 'a_b'],
    ['space inside', 'a b'],
    ['reserved', 'admin'],
    ['reserved in another case', 'Settings'],
  ])('rejects %s (%j)', (_label, username) => {
    expect(usernameSchema.safeParse(username).success).toBe(false);
  });
});
