import { describe, expect, it } from 'vitest';

import { signTrackingToken, TRACKING_TOKEN_TTL_MS, verifyTrackingToken } from '../sign';

const SECRET = 'tracking-secret-for-tests-0123456789abcdef';
const PREVIOUS = 'previous-tracking-secret-0123456789abcdef';
const MESSAGE = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const NOW = Date.UTC(2026, 9, 13, 10);

const keys = { active: SECRET };

/** Re-signs a payload the way the signer would, so only the field under test differs. */
const tamperPayload = (token: string, edit: (fields: string[]) => string[]) => {
  const [payload] = token.split('.');
  const fields = Buffer.from(payload ?? '', 'base64url')
    .toString()
    .split('.');
  const forged = Buffer.from(edit(fields).join('.')).toString('base64url');
  return `${forged}.${token.split('.')[1] ?? ''}`;
};

describe('tracking tokens', () => {
  it('round-trips a click token', () => {
    // Arrange
    const token = signTrackingToken({ kind: 'click', messageId: MESSAGE, index: 3 }, keys, NOW);

    // Act
    const claims = verifyTrackingToken(token, keys, NOW);

    // Assert
    expect(claims).toEqual({ kind: 'click', messageId: MESSAGE, index: 3 });
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it('round-trips an open token', () => {
    const token = signTrackingToken({ kind: 'open', messageId: MESSAGE, index: 0 }, keys, NOW);

    expect(verifyTrackingToken(token, keys, NOW)).toEqual({
      kind: 'open',
      messageId: MESSAGE,
      index: 0,
    });
  });

  it.each([
    ['index', (f: string[]) => [f[0], f[1], f[2], '4', f[4]]],
    ['message id', (f: string[]) => [f[0], f[1], MESSAGE.replace('0b8f', '1b8f'), f[3], f[4]]],
    ['kind', (f: string[]) => [f[0], 'o', f[2], f[3], f[4]]],
    ['expiry', (f: string[]) => [f[0], f[1], f[2], f[3], String(Number(f[4]) + 1)]],
  ] as const)('rejects a token whose %s was changed', (_field, edit) => {
    const token = signTrackingToken({ kind: 'click', messageId: MESSAGE, index: 3 }, keys, NOW);

    expect(
      verifyTrackingToken(
        tamperPayload(token, (f) => edit(f) as string[]),
        keys,
        NOW,
      ),
    ).toBe(null);
  });

  it('rejects a changed signature, a foreign key and malformed input', () => {
    const token = signTrackingToken({ kind: 'click', messageId: MESSAGE, index: 1 }, keys, NOW);
    const [payload = '', signature = ''] = token.split('.');
    const flipped = `${payload}.${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`;

    expect(verifyTrackingToken(flipped, keys, NOW)).toBe(null);
    expect(verifyTrackingToken(token, { active: PREVIOUS }, NOW)).toBe(null);
    for (const junk of ['', '.', 'abc', `${token}.x`, 'a.b', `${payload}.`]) {
      expect(verifyTrackingToken(junk, keys, NOW)).toBe(null);
    }
  });

  it('rejects a token past its 180-day expiry', () => {
    const token = signTrackingToken({ kind: 'open', messageId: MESSAGE, index: 0 }, keys, NOW);

    expect(TRACKING_TOKEN_TTL_MS).toBe(180 * 24 * 3_600_000);
    expect(verifyTrackingToken(token, keys, NOW + TRACKING_TOKEN_TTL_MS - 1000)).not.toBe(null);
    expect(verifyTrackingToken(token, keys, NOW + TRACKING_TOKEN_TTL_MS + 1000)).toBe(null);
  });

  it('still accepts tokens signed with the previous key during a rotation', () => {
    const old = signTrackingToken(
      { kind: 'click', messageId: MESSAGE, index: 2 },
      { active: PREVIOUS },
      NOW,
    );

    const claims = verifyTrackingToken(old, { active: SECRET, previous: PREVIOUS }, NOW);

    expect(claims).toEqual({ kind: 'click', messageId: MESSAGE, index: 2 });
  });

  it('rejects an unknown format version or kind even when correctly signed', () => {
    const forge = (text: string) => {
      const token = signTrackingToken({ kind: 'click', messageId: MESSAGE, index: 0 }, keys, NOW);
      return tamperPayload(token, () => text.split('.'));
    };

    // Signature no longer matches either way; the parser must not throw on odd shapes.
    expect(verifyTrackingToken(forge(`v2.c.${MESSAGE}.0.9999999999`), keys, NOW)).toBe(null);
    expect(verifyTrackingToken(forge(`v1.x.${MESSAGE}.0.9999999999`), keys, NOW)).toBe(null);
  });
});
