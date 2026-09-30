import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { DecryptError, UnknownKeyError } from './errors';
import type { Keyring } from './keyring';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FORMAT = /^v(\d+)\.([\w-]+)\.([\w-]*)\.([\w-]+)$/;

export interface TokenCipher {
  /** `aad` binds the ciphertext to its place, e.g. `calendar-connection:{id}:refresh`. */
  encrypt(plaintext: string, aad: string): string;
  /** Throws `DecryptError` (tampered, wrong AAD, malformed) or `UnknownKeyError`. */
  decrypt(token: string, aad: string): string;
  /** True when the token was not made with the active key (or cannot be read). */
  needsReencrypt(token: string): boolean;
}

interface Parsed {
  keyId: number;
  iv: Buffer;
  ciphertext: Buffer;
  tag: Buffer;
}

function parse(token: string): Parsed {
  const match = FORMAT.exec(token);
  if (!match) throw new DecryptError();
  const [, keyId = '', iv = '', ciphertext = '', tag = ''] = match;
  return {
    keyId: Number(keyId),
    iv: Buffer.from(iv, 'base64url'),
    ciphertext: Buffer.from(ciphertext, 'base64url'),
    tag: Buffer.from(tag, 'base64url'),
  };
}

/**
 * AES-256-GCM token encryption at rest: `v{keyId}.{iv}.{ciphertext}.{tag}` (base64url). The key
 * id lets old tokens decrypt after rotation; the GCM tag is the only integrity check needed.
 */
export function createTokenCipher({ activeKeyId, keys }: Keyring): TokenCipher {
  const keyFor = (keyId: number) => {
    const key = keys.get(keyId);
    if (key === undefined) throw new UnknownKeyError(keyId);
    return key;
  };

  return {
    encrypt(plaintext, aad) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, keyFor(activeKeyId), iv, {
        authTagLength: TAG_BYTES,
      });
      cipher.setAAD(Buffer.from(aad, 'utf8'));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const parts = [iv, ciphertext, cipher.getAuthTag()].map((part) => part.toString('base64url'));
      return [`v${String(activeKeyId)}`, ...parts].join('.');
    },

    decrypt(token, aad) {
      const { keyId, iv, ciphertext, tag } = parse(token);
      const key = keyFor(keyId);
      if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new DecryptError();
      try {
        const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(aad, 'utf8'));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      } catch {
        throw new DecryptError();
      }
    },

    needsReencrypt(token) {
      const match = FORMAT.exec(token);
      return match === null || Number(match[1]) !== activeKeyId;
    },
  };
}
