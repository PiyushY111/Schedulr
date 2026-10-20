import { randomBytes } from 'node:crypto';

import { RECOVERY_CODE_COUNT } from '@scheduler/shared';

import type { PasswordHasher } from '../../../lib/password';

import { base32Encode } from './totp';

/** F01 D3: ten base32 characters (~50 bits), shown as `xxxx-xxxx-xx`. */
const CODE_CHARS = 10;
/** 7 bytes = 56 bits, enough for ten base32 characters. */
const CODE_BYTES = 7;

const format = (raw: string) => `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, CODE_CHARS)}`;

/** Fresh codes to show once; only their hashes are stored. */
export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    codes.add(format(base32Encode(randomBytes(CODE_BYTES)).toLowerCase().slice(0, CODE_CHARS)));
  }
  return [...codes];
}

/** argon2id over the normalised code (no separators), same parameters as passwords. */
export const hashRecoveryCodes = (hasher: PasswordHasher, codes: readonly string[]) =>
  Promise.all(codes.map((code) => hasher.hash(code.replace(/-/g, ''))));

export interface StoredRecoveryCode {
  id: string;
  codeHash: string;
}

/**
 * The id of the unused code `normalised` matches (from `recoveryCodeSchema`), or null. Checks
 * every hash (at most ten), so how many were tried does not leak which one matched.
 */
export async function findRecoveryCode(
  hasher: PasswordHasher,
  stored: readonly StoredRecoveryCode[],
  normalised: string,
): Promise<string | null> {
  const matches = await Promise.all(
    stored.map(async ({ id, codeHash }) =>
      (await hasher.verify(codeHash, normalised)) ? id : null,
    ),
  );
  return matches.find((id) => id !== null) ?? null;
}
