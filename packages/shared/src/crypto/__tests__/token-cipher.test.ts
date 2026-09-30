import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { DecryptError, KeyringError, UnknownKeyError } from '../errors';
import { DEV_TOKEN_ENCRYPTION_KEYS, parseKeyring } from '../keyring';
import { createTokenCipher } from '../token-cipher';

const key = () => randomBytes(32).toString('base64');
const [KEY_1, KEY_2] = [key(), key()];
const AAD = 'calendar-connection:0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10:refresh';

const cipherWith = (csv: string, active: number) => createTokenCipher(parseKeyring(csv, active));
const cipher = cipherWith(`1:${KEY_1}`, 1);

/** Flips one bit of one base64url part of a token (0 = iv, 1 = ciphertext, 2 = tag). */
function tamper(token: string, part: 0 | 1 | 2): string {
  const [version = '', ...parts] = token.split('.');
  const bytes = Buffer.from(parts[part] ?? '', 'base64url');
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  parts[part] = bytes.toString('base64url');
  return [version, ...parts].join('.');
}

describe('token cipher', () => {
  it.each(['ya29.a0AfH6SMB-access-token', 'ünïcödé ✓ 日本', ''])('round-trips %j', (plaintext) => {
    expect(cipher.decrypt(cipher.encrypt(plaintext, AAD), AAD)).toBe(plaintext);
  });

  it('writes v{keyId}.{iv}.{ciphertext}.{tag} in base64url, with a fresh iv each time', () => {
    const [a, b] = [cipher.encrypt('same', AAD), cipher.encrypt('same', AAD)];

    expect(a).toMatch(/^v1\.[\w-]{16}\.[\w-]*\.[\w-]{22}$/);
    expect(a).not.toBe(b);
    expect(a.split('.')[1]).not.toBe(b.split('.')[1]);
  });

  it.each([0, 1, 2] as const)('refuses a token with one bit flipped (part %i)', (part) => {
    const token = cipher.encrypt('secret refresh token', AAD);

    expect(() => cipher.decrypt(tamper(token, part), AAD)).toThrow(DecryptError);
  });

  it('refuses a token moved to another row or field (AAD)', () => {
    const token = cipher.encrypt('secret', AAD);

    expect(() => cipher.decrypt(token, AAD.replace(':refresh', ':access'))).toThrow(DecryptError);
  });

  it('keeps old tokens readable after rotation and flags them for re-encryption', () => {
    const token = cipher.encrypt('secret', AAD);
    const rotated = cipherWith(`1:${KEY_1},2:${KEY_2}`, 2);

    expect(rotated.decrypt(token, AAD)).toBe('secret');
    expect(rotated.needsReencrypt(token)).toBe(true);
    expect(rotated.needsReencrypt(rotated.encrypt('secret', AAD))).toBe(false);
    expect(rotated.encrypt('secret', AAD)).toMatch(/^v2\./);
  });

  it('names an unknown key version, and refuses malformed tokens', () => {
    const token = cipher.encrypt('secret', AAD).replace(/^v1\./, 'v9.');

    expect(() => cipher.decrypt(token, AAD)).toThrow(UnknownKeyError);
    const [version, iv, body, tag] = cipher.encrypt('secret', AAD).split('.');
    const short = (part: string | undefined) => (part ?? '').slice(0, 8);
    const truncated = [
      `${String(version)}.${short(iv)}.${String(body)}.${String(tag)}`,
      `${String(version)}.${String(iv)}.${String(body)}.${short(tag)}`,
    ];
    for (const bad of ['', 'v1', 'v1.a.b', 'x1.a.b.c', 'v1.a.b.c.d', 'vx.a.b.c', ...truncated]) {
      expect(() => cipher.decrypt(bad, AAD)).toThrow(DecryptError);
    }
    expect(cipher.needsReencrypt('garbage')).toBe(true);
  });

  it('never puts the plaintext or the key in an error message', () => {
    const token = cipher.encrypt('ya29.super-secret', AAD);

    try {
      cipher.decrypt(tamper(token, 1), AAD);
    } catch (error) {
      expect(String(error)).not.toContain('super-secret');
      expect(String(error)).not.toContain(KEY_1);
    }
    expect.hasAssertions();
  });
});

describe('parseKeyring', () => {
  it('accepts the dev keyring', () => {
    expect(parseKeyring(DEV_TOKEN_ENCRYPTION_KEYS, 1).activeKeyId).toBe(1);
  });

  it.each([
    [`1:${Buffer.alloc(31).toString('base64')}`, 1, 'key 1 must be 32 bytes'],
    [`1:${KEY_1},1:${KEY_2}`, 1, 'key id 1 is listed twice'],
    [`1:${KEY_1}`, 2, 'active key 2 is not in the list'],
    [`0:${KEY_1}`, 0, 'key ids are positive integers'],
    [`99999999999999999999:${KEY_1}`, 1, 'key ids are positive integers'],
    ['1', 1, 'use id:base64key pairs'],
    ['', 1, 'use id:base64key pairs'],
  ])('refuses %j (active %i): %s', (csv, active, problem) => {
    expect(() => parseKeyring(csv, active)).toThrow(KeyringError);
    expect(() => parseKeyring(csv, active)).toThrow(problem);
  });
});
