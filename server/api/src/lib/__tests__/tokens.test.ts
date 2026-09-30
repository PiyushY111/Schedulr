import { describe, expect, it } from 'vitest';

import { generateToken, hashToken, safeEqual } from '../tokens';

describe('generateToken', () => {
  it('returns 32 random bytes as 43 url-safe characters', () => {
    const token = generateToken();

    expect(token).toHaveLength(43);
    expect(token).toMatch(/^[\w-]{43}$/);
  });

  it('never repeats across 1,000 tokens', () => {
    const tokens = new Set(Array.from({ length: 1_000 }, generateToken));

    expect(tokens.size).toBe(1_000);
  });
});

describe('hashToken', () => {
  it('is a deterministic sha256 hex digest that differs from the token', () => {
    const token = generateToken();

    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toBe(hashToken(generateToken()));
  });

  it('matches the known sha256 of "abc"', () => {
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('safeEqual', () => {
  it.each([
    ['equal strings', 'abc', 'abc', true],
    ['different strings of equal length', 'abc', 'abd', false],
    ['different lengths', 'abc', 'abcd', false],
    ['two empty strings', '', '', true],
    ['multi-byte characters', 'é', 'e', false],
  ])('%s', (_label, a, b, expected) => {
    expect(safeEqual(a, b)).toBe(expected);
  });
});
