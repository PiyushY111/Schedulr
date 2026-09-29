import { readFileSync } from 'node:fs';

import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@scheduler/shared';

/**
 * The 10,000 most common passwords of 12–128 printable ASCII characters (lowercased) from
 * SecLists `xato-net-10-million-passwords-1000000.txt`. Shorter entries are omitted: the length
 * rule already rejects them. Copied next to the bundle by tsup.config.ts.
 */
const COMMON_PASSWORDS_FILE = new URL('./common-passwords.txt', import.meta.url);

let commonPasswords: ReadonlySet<string> | undefined;

function loadCommonPasswords(): ReadonlySet<string> {
  commonPasswords ??= new Set(
    readFileSync(COMMON_PASSWORDS_FILE, 'utf8')
      .split('\n')
      .filter((line) => line.length > 0),
  );
  return commonPasswords;
}

export type PasswordWeakness = 'too_short' | 'too_long' | 'common';

export type PasswordStrength = { ok: true } | { ok: false; reason: PasswordWeakness };

/** Length plus a common-password check (decision D6: no zxcvbn). */
export function validatePasswordStrength(password: string): PasswordStrength {
  if (password.length < PASSWORD_MIN_LENGTH) return { ok: false, reason: 'too_short' };
  if (password.length > PASSWORD_MAX_LENGTH) return { ok: false, reason: 'too_long' };
  if (loadCommonPasswords().has(password.toLowerCase())) return { ok: false, reason: 'common' };
  return { ok: true };
}
