import { createPrivateKey, createPublicKey } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { generateRsaDkimKeyPair, RSA_MODULUS_BITS } from '../key-pair';

describe('generateRsaDkimKeyPair', () => {
  it('makes a 2048-bit RSA pair whose base64 SPKI matches the PKCS#8 private key', () => {
    const pair = generateRsaDkimKeyPair();

    const fromPrivate = createPublicKey(createPrivateKey(pair.privateKey))
      .export({ type: 'spki', format: 'der' })
      .toString('base64');
    expect(fromPrivate).toBe(pair.publicKey);
    expect(pair.privateKey).toMatch(/^-----BEGIN PRIVATE KEY-----/);
    expect(
      createPublicKey({ key: Buffer.from(pair.publicKey, 'base64'), format: 'der', type: 'spki' })
        .asymmetricKeyDetails?.modulusLength,
    ).toBe(RSA_MODULUS_BITS);
  });
});
