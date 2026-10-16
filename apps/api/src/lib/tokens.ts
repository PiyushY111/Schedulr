import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import type { TokenCipher } from '@scheduler/shared/crypto';

/** 256 bits: session cookies, email-verification and password-reset tokens. */
const TOKEN_BYTES = 32;

/** A random, URL-safe token (43 base64url characters). Hand it to the user; store only its hash. */
export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/** sha256 hex digest. Tokens are high-entropy, so an unsalted fast hash is the right tool here. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time string comparison. Unequal lengths return false early (length is not secret). */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The row a stored token belongs to; the pair is the ciphertext's AAD. */
export interface TokenPlace {
  kind: 'single-use-link' | 'poll';
  id: string;
}

const tokenAad = ({ kind, id }: TokenPlace) => `${kind}:${id}:token`;

/**
 * Phase 11 (D2): the raw link token encrypted at rest (TokenCipher, Phase 5), so the owner can
 * copy the link again. Lookups still use `hashToken`; the key version is inside the ciphertext.
 */
export function encryptToken(
  cipher: Pick<TokenCipher, 'encrypt'>,
  token: string,
  place: TokenPlace,
): string {
  return cipher.encrypt(token, tokenAad(place));
}

/** @throws DecryptError when the ciphertext was tampered with or belongs to another row. */
export function decryptToken(
  cipher: Pick<TokenCipher, 'decrypt'>,
  stored: string,
  place: TokenPlace,
): string {
  return cipher.decrypt(stored, tokenAad(place));
}
