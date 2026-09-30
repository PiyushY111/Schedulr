import { describe, expect, it } from 'vitest';

import { isReservedUsername, RESERVED_USERNAMES } from '../reserved-usernames';

describe('reserved usernames', () => {
  it.each(['auth', 'app', 'api', 'admin', 'l', 'q', 'embed', 'health', 'ready'])(
    'reserves %s',
    (name) => {
      expect(isReservedUsername(name)).toBe(true);
    },
  );

  it.each(['booking', 'manage', 'unsubscribe', 'a', 'p', 'f', 'w', 'privacy', 'terms'])(
    'reserves the planned top-level route %s',
    (name) => {
      expect(isReservedUsername(name)).toBe(true);
    },
  );

  it('matches case-insensitively and ignores surrounding whitespace', () => {
    expect(isReservedUsername('  Admin ')).toBe(true);
  });

  it('allows ordinary usernames', () => {
    expect(isReservedUsername('piyush')).toBe(false);
  });

  it('keeps the list lowercase and unique', () => {
    const lowercased = RESERVED_USERNAMES.map((name) => name.toLowerCase());

    expect(new Set(lowercased).size).toBe(RESERVED_USERNAMES.length);
    expect(lowercased).toEqual([...RESERVED_USERNAMES]);
  });
});
