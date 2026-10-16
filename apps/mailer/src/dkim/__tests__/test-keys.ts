import { generateKeyPairSync } from 'node:crypto';

import type { DNSResolver } from 'mailauth';

export interface TestKeyPair {
  privateKey: string;
  /** Base64 SPKI, as published in the DKIM TXT record (p=). */
  publicKey: string;
}

export function rsaKeyPair(): TestKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}

export function ed25519KeyPair(): TestKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  // RFC 8463: p= is the raw 32-byte key, not the SPKI wrapper.
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: spki.subarray(spki.length - 32).toString('base64'),
  };
}

/** A DNS stub that answers `<selector>._domainkey.<domain>` TXT lookups. */
export function stubDkimResolver(
  records: Record<string, { key: TestKeyPair; type: 'rsa' | 'ed25519' }>,
): DNSResolver {
  return (name, rrtype) => {
    const record = records[name.toLowerCase()];
    if (rrtype !== 'TXT' || record === undefined) {
      return Promise.reject(
        Object.assign(new Error(`queryTxt ENOTFOUND ${name}`), { code: 'ENOTFOUND' }),
      );
    }
    return Promise.resolve([[`v=DKIM1; k=${record.type}; p=${record.key.publicKey}`]]);
  };
}
