import { createHash, randomBytes } from 'node:crypto';

const VERIFIER_BYTES = 32;

/** 32 random bytes as base64url: a 43-character verifier (RFC 7636 allows 43–128). */
export const createVerifier = (): string => randomBytes(VERIFIER_BYTES).toString('base64url');

/** `S256`: base64url(SHA-256(verifier)). */
export const challengeS256 = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

/** An unguessable OAuth `state`. */
export const createState = (): string => randomBytes(VERIFIER_BYTES).toString('base64url');
