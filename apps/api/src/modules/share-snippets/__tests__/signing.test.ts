import { describe, expect, it } from 'vitest';

import { signSnippetToken, snippetKeyringOf, verifySnippetToken } from '../signing';
import type { SnippetClaims } from '../signing';

/** Phase 11 M6: `/q/:token` links are HMAC-signed, key-versioned and expire. */
const SECRET = 'a-snippet-signing-secret-0123456789abcdefgh';
const OLD = 'an-older-snippet-secret-0123456789abcdefghi';
const NOW = Date.UTC(2026, 9, 14, 12);
const CLAIMS: SnippetClaims = {
  snippetId: '5d0c4b0e-8a3f-4c7b-9b1e-2f6a7c8d9e0f',
  index: 2,
  expiresAt: NOW + 3_600_000,
};
const keyring = snippetKeyringOf({ secret: SECRET, version: 1 });

/** The same token with one character changed at `position` of a segment. */
function flip(token: string, segment: 0 | 1, position: number): string {
  const parts = token.split('.');
  const part = parts[segment] ?? '';
  const char = part[position] === 'A' ? 'B' : 'A';
  parts[segment] = `${part.slice(0, position)}${char}${part.slice(position + 1)}`;
  return parts.join('.');
}

describe('snippet link signing', () => {
  it('round-trips the claims', () => {
    const token = signSnippetToken(CLAIMS, keyring);

    expect(verifySnippetToken(token, keyring, NOW)).toEqual({ ok: true, claims: CLAIMS });
  });

  it('is URL-safe: two base64url segments', () => {
    expect(signSnippetToken(CLAIMS, keyring)).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  });

  it('refuses a changed payload', () => {
    const token = signSnippetToken(CLAIMS, keyring);

    expect(verifySnippetToken(flip(token, 0, 5), keyring, NOW)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('refuses a changed signature, even in its last character', () => {
    const token = signSnippetToken(CLAIMS, keyring);
    const signature = token.split('.')[1] ?? '';

    expect(verifySnippetToken(flip(token, 1, 3), keyring, NOW).ok).toBe(false);
    expect(verifySnippetToken(flip(token, 1, signature.length - 1), keyring, NOW).ok).toBe(false);
  });

  it('refuses a token signed with another key', () => {
    const token = signSnippetToken(CLAIMS, snippetKeyringOf({ secret: OLD, version: 1 }));

    expect(verifySnippetToken(token, keyring, NOW).ok).toBe(false);
  });

  it('reports an expired link with its claims (the signature was good)', () => {
    const token = signSnippetToken(CLAIMS, keyring);

    expect(verifySnippetToken(token, keyring, CLAIMS.expiresAt)).toEqual({
      ok: false,
      reason: 'expired',
      claims: CLAIMS,
    });
  });

  it('keeps links of the previous key working during a rotation', () => {
    const before = signSnippetToken(CLAIMS, snippetKeyringOf({ secret: OLD, version: 1 }));
    const rotated = snippetKeyringOf({ secret: SECRET, version: 2, previous: OLD });

    expect(verifySnippetToken(before, rotated, NOW)).toEqual({ ok: true, claims: CLAIMS });
    expect(signSnippetToken(CLAIMS, rotated)).not.toBe(before);
  });

  it('refuses a key version it does not know', () => {
    const future = signSnippetToken(CLAIMS, snippetKeyringOf({ secret: SECRET, version: 3 }));

    expect(verifySnippetToken(future, keyring, NOW).ok).toBe(false);
  });

  it.each([
    '',
    'no-dot',
    'a.b.c',
    '.',
    `${'x'.repeat(600)}.${'y'.repeat(43)}`,
    `${Buffer.from('not json').toString('base64url')}.${'A'.repeat(43)}`,
  ])('refuses garbage %#', (token) => {
    expect(verifySnippetToken(token, keyring, NOW)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('refuses well-signed claims of the wrong shape', () => {
    const forged = signSnippetToken({ ...CLAIMS, index: 99 }, keyring);

    expect(verifySnippetToken(forged, keyring, NOW).ok).toBe(false);
  });

  it('signs whole seconds, never before the expiry', () => {
    const token = signSnippetToken({ ...CLAIMS, expiresAt: NOW + 1_500 }, keyring);

    expect(verifySnippetToken(token, keyring, NOW + 1_999).ok).toBe(true);
    expect(verifySnippetToken(token, keyring, NOW + 2_000).ok).toBe(false);
  });
});
