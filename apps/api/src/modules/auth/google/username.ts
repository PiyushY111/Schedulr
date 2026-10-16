import { randomBytes } from 'node:crypto';

import { USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH, usernameSchema } from '@scheduler/shared';

const FALLBACK = 'owner';
const SUFFIX = '-owner';

const trimHyphens = (value: string) => value.replace(/^-+|-+$/g, '');

/**
 * A valid starting username from an email's local part, for owners created by Google sign-in
 * (they can change it in Settings, M8). There is only one user, so no collision suffix needed.
 */
export function usernameFromEmail(email: string): string {
  const local = email.slice(0, Math.max(0, email.lastIndexOf('@'))).toLowerCase();
  const slug = trimHyphens(
    trimHyphens(local.replace(/[^a-z0-9]+/g, '-')).slice(0, USERNAME_MAX_LENGTH),
  );
  if (slug.length === 0) return FALLBACK;
  if (slug.length >= USERNAME_MIN_LENGTH && usernameSchema.safeParse(slug).success) return slug;
  return `${slug.slice(0, USERNAME_MAX_LENGTH - SUFFIX.length)}${SUFFIX}`;
}

const RANDOM_CHARS = 4;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Multi-user: `base` is taken by another page, so add `-xxxx` (random a-z0-9), trimming the base so
 * the result still fits the username rules.
 */
export function withSuffix(base: string): string {
  const random = Array.from(
    randomBytes(RANDOM_CHARS),
    (byte) => ALPHABET[byte % ALPHABET.length] ?? 'x',
  ).join('');
  const room = USERNAME_MAX_LENGTH - RANDOM_CHARS - 1;
  return `${trimHyphens(base.slice(0, room))}-${random}`;
}
