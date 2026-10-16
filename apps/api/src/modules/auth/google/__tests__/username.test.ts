import { describe, expect, it } from 'vitest';

import { usernameSchema } from '@scheduler/shared';

import { usernameFromEmail, withSuffix } from '../username';

describe('usernameFromEmail', () => {
  it.each([
    ['Jane.Doe+cal@gmail.com', 'jane-doe-cal'],
    ['jane@example.com', 'jane'],
    ['a@x.io', 'a-owner'],
    ['admin@x.io', 'admin-owner'],
    ['...@x.io', 'owner'],
    ['--x--@x.io', 'x-owner'],
    [`${'long'.repeat(20)}@x.io`, 'long'.repeat(7) + 'lo'],
    ['Ünïcode.名前@x.io', 'n-code'],
  ])('%s → %s (always a valid username)', (email, expected) => {
    const username = usernameFromEmail(email);

    expect(username).toBe(expected);
    expect(usernameSchema.safeParse(username).success).toBe(true);
  });
});

describe("withSuffix (multi-user: the name is someone else's page)", () => {
  it.each(['priya', 'long'.repeat(7) + 'lo', 'admin-owner'])(
    'adds a random 4-character suffix to %s and stays valid',
    (base) => {
      const username = withSuffix(base);

      expect(username).toMatch(/-[a-z0-9]{4}$/);
      expect(username.startsWith(base.slice(0, 10))).toBe(true);
      expect(usernameSchema.safeParse(username).success).toBe(true);
    },
  );

  it('gives different results on each call', () => {
    expect(withSuffix('priya')).not.toBe(withSuffix('priya'));
  });
});
