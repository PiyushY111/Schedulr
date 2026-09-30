import { KeyringError } from './errors';

export const KEY_BYTES = 32;

/**
 * Development and tests only: production refuses it (env schema). Generate real keys with
 * `openssl rand -base64 32`.
 */
export const DEV_TOKEN_ENCRYPTION_KEYS = '1:ZGV2LW9ubHktdG9rZW4ta2V5LW5ldmVyLWluLXByb2Q=';
export const DEV_TOKEN_ENCRYPTION_KEY_ID = 1;

export interface Keyring {
  activeKeyId: number;
  keys: ReadonlyMap<number, Buffer>;
}

const PAIR = /^(\d+):([A-Za-z0-9+/]+={0,2})$/;

/** `TOKEN_ENCRYPTION_KEYS=1:<base64 32 bytes>,2:<…>` plus the id that encrypts new tokens. */
export function parseKeyring(keysCsv: string, activeKeyId: number): Keyring {
  const keys = new Map<number, Buffer>();
  for (const entry of keysCsv.split(',').map((part) => part.trim())) {
    const match = PAIR.exec(entry);
    if (!match) throw new KeyringError('use id:base64key pairs separated by commas');
    const id = Number(match[1]);
    if (!Number.isSafeInteger(id) || id < 1)
      throw new KeyringError('key ids are positive integers');
    if (keys.has(id)) throw new KeyringError(`key id ${String(id)} is listed twice`);
    const key = Buffer.from(String(match[2]), 'base64');
    if (key.length !== KEY_BYTES) {
      throw new KeyringError(`key ${String(id)} must be ${String(KEY_BYTES)} bytes (base64)`);
    }
    keys.set(id, key);
  }
  if (!keys.has(activeKeyId)) {
    throw new KeyringError(`active key ${String(activeKeyId)} is not in the list`);
  }
  return { activeKeyId, keys };
}
