import { describe, expect, it } from 'vitest';

import { recoveryCodeSchema } from '@scheduler/shared';

import { createPasswordHasher } from '../../../../lib/password';
import { findRecoveryCode, generateRecoveryCodes, hashRecoveryCodes } from '../recovery-codes';

// Low memory keeps the suite fast; the parameters are the hasher's, not this module's.
const hasher = createPasswordHasher({ memoryKib: 1024 });

describe('generateRecoveryCodes', () => {
  it('makes ten distinct xxxx-xxxx-xx base32 codes', () => {
    const codes = generateRecoveryCodes();

    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{2}$/);
  });

  it('is never the same twice', () => {
    expect(generateRecoveryCodes()).not.toEqual(generateRecoveryCodes());
  });
});

describe('hashRecoveryCodes and findRecoveryCode', () => {
  it('stores argon2id hashes only and finds the stored code a typed one matches', async () => {
    const codes = generateRecoveryCodes().slice(0, 3);
    const hashes = await hashRecoveryCodes(hasher, codes);
    const stored = hashes.map((codeHash, index) => ({ id: `id-${String(index)}`, codeHash }));

    expect(hashes.every((hash) => hash.startsWith('$argon2id$'))).toBe(true);
    expect(hashes.join()).not.toContain(codes[1]?.replace(/-/g, '') ?? '?');
    const typed = recoveryCodeSchema.parse((codes[1] ?? '').toUpperCase());
    expect(await findRecoveryCode(hasher, stored, typed)).toBe('id-1');
  });

  it('finds nothing for a code that is not in the set', async () => {
    const stored = (await hashRecoveryCodes(hasher, generateRecoveryCodes().slice(0, 2))).map(
      (codeHash, index) => ({ id: String(index), codeHash }),
    );

    expect(await findRecoveryCode(hasher, stored, 'aaaaaaaaaa')).toBeNull();
    expect(await findRecoveryCode(hasher, [], 'aaaaaaaaaa')).toBeNull();
  });
});
