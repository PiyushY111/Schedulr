import { describe, expect, it } from 'vitest';

import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  otpauthUri,
  totpCode,
  totpStep,
  verifyTotp,
} from '../totp';

/** RFC 6238 appendix B: the SHA-1 seed is the ASCII string "12345678901234567890". */
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
const SECOND = 1000;

describe('totpCode (RFC 6238 test vectors, SHA-1, 8 digits)', () => {
  it.each([
    [59, '94287082'],
    [1_111_111_109, '07081804'],
    [1_111_111_111, '14050471'],
    [1_234_567_890, '89005924'],
    [2_000_000_000, '69279037'],
    [20_000_000_000, '65353130'],
  ])('at T=%i gives %s', (seconds, expected) => {
    expect(totpCode(RFC_SECRET, totpStep(seconds * SECOND), 8)).toBe(expected);
  });

  it('gives the last six of those digits by default (what authenticator apps show)', () => {
    expect(totpCode(RFC_SECRET, totpStep(59 * SECOND))).toBe('287082');
  });
});

describe('verifyTotp', () => {
  const now = 1_234_567_890 * SECOND;
  const codeAt = (offsetSec: number) => totpCode(RFC_SECRET, totpStep(now + offsetSec * SECOND));

  it('accepts the current code and returns its step', () => {
    expect(verifyTotp(RFC_SECRET, codeAt(0), now)).toBe(totpStep(now));
  });

  it.each([-30, 30])('accepts a code one step away (%i s: clock skew)', (offset) => {
    expect(verifyTotp(RFC_SECRET, codeAt(offset), now)).toBe(totpStep(now + offset * SECOND));
  });

  it.each([-90, 90])('rejects a code three steps away (%i s)', (offset) => {
    expect(verifyTotp(RFC_SECRET, codeAt(offset), now)).toBeNull();
  });

  it('rejects a wrong code and a malformed one', () => {
    const wrong = String((Number(codeAt(0)) + 1) % 1_000_000).padStart(6, '0');
    expect(verifyTotp(RFC_SECRET, wrong, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', now)).toBeNull();
  });
});

describe('secrets and URIs', () => {
  it('makes a fresh 20-byte base32 secret each time', () => {
    const secret = generateTotpSecret();

    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret)).toHaveLength(20);
    expect(generateTotpSecret()).not.toBe(secret);
  });

  it('round-trips base32 and ignores case, spaces and padding when decoding', () => {
    const bytes = Buffer.from('hello, 2FA!');

    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    expect(base32Decode('nbsw y3dp====')).toEqual(Buffer.from('hello'));
  });

  it('builds an otpauth URI with issuer, account, and the algorithm every app supports', () => {
    const uri = new URL(
      otpauthUri({ secret: RFC_SECRET, account: 'jane@example.com', issuer: 'Schedulr' }),
    );

    expect(uri.protocol).toBe('otpauth:');
    expect(uri.host).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe('/Schedulr:jane@example.com');
    expect(Object.fromEntries(uri.searchParams)).toEqual({
      secret: RFC_SECRET,
      issuer: 'Schedulr',
      algorithm: 'SHA1',
      digits: '6',
      period: '30',
    });
  });
});
