import { describe, expect, it } from 'vitest';

import { usernameSchema } from '@scheduler/shared';

import { usernameFromEmail } from '../username';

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
