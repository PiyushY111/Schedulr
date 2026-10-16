import { createPublicKey } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { ed25519PublicKey, generateDkimKeys, RSA_MODULUS_BITS } from '../dkim-keys';

describe('generateDkimKeys', () => {
  it('makes an RSA-2048 PKCS#8 key and its base64 SPKI for the TXT record', () => {
    const { rsa, ed25519 } = generateDkimKeys({ ed25519: false });

    expect(rsa.privateKey).toMatch(/^-----BEGIN PRIVATE KEY-----/);
    const spki = createPublicKey({
      key: Buffer.from(rsa.publicKey, 'base64'),
      format: 'der',
      type: 'spki',
    });
    expect(spki.asymmetricKeyDetails?.modulusLength).toBe(RSA_MODULUS_BITS);
    expect(ed25519).toBeUndefined();
  });

  it('adds an Ed25519 key whose p= is the raw 32-byte key (44 base64 chars)', () => {
    const { ed25519 } = generateDkimKeys({ ed25519: true });

    expect(ed25519?.publicKey).toHaveLength(44);
    expect(Buffer.from(ed25519?.publicKey ?? '', 'base64')).toHaveLength(32);
  });
});

describe('ed25519PublicKey', () => {
  it('derives the published key from the private key (the DB stores only the private one)', () => {
    const { ed25519 } = generateDkimKeys({ ed25519: true });

    expect(ed25519PublicKey(ed25519?.privateKey ?? '')).toBe(ed25519?.publicKey);
  });
});
