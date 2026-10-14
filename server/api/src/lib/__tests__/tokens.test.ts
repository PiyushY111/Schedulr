import { describe, expect, it } from 'vitest';

import { createTokenCipher, DecryptError } from '@scheduler/shared/crypto';

import { decryptToken, encryptToken, generateToken, hashToken, safeEqual } from '../tokens';

const key = (fill: number) => Buffer.alloc(32, fill);
const cipherWith = (activeKeyId: number) =>
  createTokenCipher({
    activeKeyId,
    keys: new Map([
      [1, key(1)],
      [2, key(2)],
    ]),
  });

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

describe('encryptToken / decryptToken (Phase 11 D2)', () => {
  const place = { kind: 'single-use-link', id: '6f1c0d1e-4b8a-4c51-9f0e-3f3c2a1b0c9d' } as const;

  it('round-trips a token bound to its row', () => {
    const cipher = cipherWith(1);
    const token = generateToken();

    const stored = encryptToken(cipher, token, place);

    expect(stored).not.toContain(token);
    expect(decryptToken(cipher, stored, place)).toBe(token);
  });

  it('records the key version, so tokens from a rotated-out active key still decrypt', () => {
    const token = generateToken();
    const stored = encryptToken(cipherWith(1), token, place);

    expect(stored.startsWith('v1.')).toBe(true);
    expect(decryptToken(cipherWith(2), stored, place)).toBe(token);
    expect(encryptToken(cipherWith(2), token, place).startsWith('v2.')).toBe(true);
  });

  it('refuses a ciphertext moved to another row or kind', () => {
    const cipher = cipherWith(1);
    const stored = encryptToken(cipher, generateToken(), place);

    expect(() =>
      decryptToken(cipher, stored, { ...place, id: '00000000-0000-4000-8000-000000000000' }),
    ).toThrow(DecryptError);
    expect(() => decryptToken(cipher, stored, { ...place, kind: 'poll' })).toThrow(DecryptError);
  });
});
