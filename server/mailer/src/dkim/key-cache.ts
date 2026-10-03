import type { TokenCipher } from '@scheduler/shared/crypto';

import type { DkimKey } from './sign';

/** An EmailDomain row as the mailer reads it (keys still encrypted). */
export interface DomainKeyRecord {
  id: string;
  domain: string;
  dkimSelector: string;
  encryptedDkimKey: string;
  ed25519Selector: string | null;
  encryptedEd25519Key: string | null;
}

export interface DomainKeySource {
  findDomain(domain: string): Promise<DomainKeyRecord | null>;
}

export interface DkimKeyCache {
  /** Signing keys for a From domain: RSA always, ed25519 too when enabled. Empty if unknown. */
  keysFor(domain: string): Promise<DkimKey[]>;
  /** Drops every decrypted key (SIGTERM, key rotation). */
  clear(): void;
}

const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 32;

/** Phase 7 D3: the key's place is bound into its ciphertext. */
export const dkimKeyAad = (domainId: string, selector: string): string =>
  `email-domain:${domainId}:dkim:${selector}`;

/**
 * Decrypts EmailDomain keys once and keeps them in memory for 10 minutes (bounded, oldest out
 * first), so a busy mailer does not decrypt per message.
 */
export function createDkimKeyCache(deps: {
  source: DomainKeySource;
  cipher: Pick<TokenCipher, 'decrypt'>;
  now: () => number;
  ed25519Enabled: boolean;
}): DkimKeyCache {
  const entries = new Map<string, { keys: DkimKey[]; expiresAt: number }>();

  function decryptKeys(record: DomainKeyRecord): DkimKey[] {
    const rsa: DkimKey = {
      domain: record.domain,
      selector: record.dkimSelector,
      privateKey: deps.cipher.decrypt(
        record.encryptedDkimKey,
        dkimKeyAad(record.id, record.dkimSelector),
      ),
      algorithm: 'rsa-sha256',
    };
    const { ed25519Selector, encryptedEd25519Key } = record;
    if (!deps.ed25519Enabled || ed25519Selector === null || encryptedEd25519Key === null)
      return [rsa];
    return [
      rsa,
      {
        domain: record.domain,
        selector: ed25519Selector,
        privateKey: deps.cipher.decrypt(
          encryptedEd25519Key,
          dkimKeyAad(record.id, ed25519Selector),
        ),
        algorithm: 'ed25519-sha256',
      },
    ];
  }

  return {
    async keysFor(domain) {
      const key = domain.toLowerCase();
      const cached = entries.get(key);
      if (cached !== undefined && cached.expiresAt > deps.now()) return cached.keys;
      entries.delete(key);
      const record = await deps.source.findDomain(key);
      const keys = record === null ? [] : decryptKeys(record);
      if (entries.size >= MAX_ENTRIES) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(key, { keys, expiresAt: deps.now() + TTL_MS });
      return keys;
    },
    clear() {
      entries.clear();
    },
  };
}
