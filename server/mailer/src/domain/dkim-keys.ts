import { generateKeyPairSync } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

import { generateRsaDkimKeyPair } from '@scheduler/email-engine';
import type { DkimKeyPair } from '@scheduler/email-engine';

export { ed25519PublicKey, RSA_MODULUS_BITS } from '@scheduler/email-engine';
export type { DkimKeyPair } from '@scheduler/email-engine';

const ED25519_RAW_BYTES = 32;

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
  const keys: GeneratedDkimKeys = { rsa: generateRsaDkimKeyPair() };
  if (!options.ed25519) return keys;
  const ed = generateKeyPairSync('ed25519');
  return {
    ...keys,
    ed25519: { privateKey: pkcs8(ed.privateKey), publicKey: rawEd25519(ed.publicKey) },
  };
}
