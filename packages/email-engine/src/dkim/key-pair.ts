import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';

/** Phase 7 D7 / Phase 10 D8: RSA-2048 rsa-sha256 is the required signature. */
export const RSA_MODULUS_BITS = 2048;

export interface DkimKeyPair {
  /** PKCS#8 PEM: encrypted before it is stored, never printed. */
  privateKey: string;
  /** Base64 SPKI for the TXT p= tag. */
  publicKey: string;
}

/** A fresh signing key (domain:add, and every rotation). */
export function generateRsaDkimKeyPair(): DkimKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: RSA_MODULUS_BITS });
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}

/** Phase 7 D3: a key's place is bound into its ciphertext (TokenCipher AAD). */
export const dkimKeyAad = (domainId: string, selector: string): string =>
  `email-domain:${domainId}:dkim:${selector}`;

const ED25519_RAW_BYTES = 32;

/** RFC 8463 §4.2: an Ed25519 TXT p= is the raw 32-byte key, derived from the stored private key. */
export function ed25519PublicKey(privateKeyPem: string): string {
  const spki = createPublicKey(createPrivateKey(privateKeyPem)).export({
    type: 'spki',
    format: 'der',
  });
  return spki.subarray(spki.length - ED25519_RAW_BYTES).toString('base64');
}
