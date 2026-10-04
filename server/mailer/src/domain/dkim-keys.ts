import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

/** Phase 7 D7: RSA-2048 rsa-sha256 is the required signature. */
export const RSA_MODULUS_BITS = 2048;
const ED25519_RAW_BYTES = 32;

export interface DkimKeyPair {
  /** PKCS#8 PEM: encrypted before it is stored, never printed. */
  privateKey: string;
  /** Base64 for the TXT p= tag. */
  publicKey: string;
}

export interface GeneratedDkimKeys {
  rsa: DkimKeyPair;
  ed25519?: DkimKeyPair | undefined;
}

const pkcs8 = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' }).toString();

/** RFC 8463 §4.2: p= is the raw public key, not the SPKI wrapper around it. */
const rawEd25519 = (publicKey: KeyObject) => {
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  return spki.subarray(spki.length - ED25519_RAW_BYTES).toString('base64');
};

export function generateDkimKeys(options: { ed25519: boolean }): GeneratedDkimKeys {
  const rsa = generateKeyPairSync('rsa', { modulusLength: RSA_MODULUS_BITS });
  const keys: GeneratedDkimKeys = {
    rsa: {
      privateKey: pkcs8(rsa.privateKey),
      publicKey: rsa.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    },
  };
  if (!options.ed25519) return keys;
  const ed = generateKeyPairSync('ed25519');
  return {
    ...keys,
    ed25519: { privateKey: pkcs8(ed.privateKey), publicKey: rawEd25519(ed.publicKey) },
  };
}

/** The Ed25519 TXT value is derived from the stored private key (there is no public-key column). */
export function ed25519PublicKey(privateKeyPem: string): string {
  return rawEd25519(createPublicKey(createPrivateKey(privateKeyPem)));
}
