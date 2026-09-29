import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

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
