import { createHmac } from 'node:crypto';

import { z } from 'zod';

import type { EpochMs } from '@scheduler/scheduling';
import { SNIPPET_MAX_SLOTS } from '@scheduler/shared';

import { safeEqual } from '../../lib/tokens';

/**
 * Phase 11 M6 signed `/q/:token` links (pure: no I/O, no env). A token is
 * `base64url(JSON { v, s, i, e }) + "." + base64url(HMAC-SHA256(key v, payload segment))`:
 * key version, snippet id, slot index, expiry (unix seconds). The signature stops enumeration and
 * lets garbage be refused without a database read; the row still decides revoked / booked.
 */

export interface SnippetClaims {
  snippetId: string;
  index: number;
  /** Epoch ms, whole seconds (the token carries seconds). */
  expiresAt: EpochMs;
}

export interface SnippetKeyring {
  /** The version new links are signed with. */
  activeVersion: number;
  keys: ReadonlyMap<number, string>;
}

export type SnippetVerification =
  | { ok: true; claims: SnippetClaims }
  | { ok: false; reason: 'invalid' }
  | { ok: false; reason: 'expired'; claims: SnippetClaims };

/** Longer than any real token (payload ≈ 110, signature 43 characters). */
const MAX_TOKEN_LENGTH = 512;
const SIGNATURE_LENGTH = 43;
const MS_PER_SECOND = 1000;
const SEGMENT = /^[A-Za-z0-9_-]+$/;

const payloadSchema = z.strictObject({
  v: z.int().positive(),
  s: z.uuid(),
  i: z
    .int()
    .min(0)
    .max(SNIPPET_MAX_SLOTS - 1),
  e: z.int().positive(),
});

const INVALID = { ok: false, reason: 'invalid' } as const;

/** The active key, and the previous one (version − 1) while a rotation is under way. */
export function snippetKeyringOf({
  secret,
  version,
  previous,
}: {
  secret: string;
  version: number;
  previous?: string | undefined;
}): SnippetKeyring {
  const keys = new Map([[version, secret]]);
  if (previous !== undefined && version > 1) keys.set(version - 1, previous);
  return { activeVersion: version, keys };
}

const mac = (secret: string, payload: string) =>
  createHmac('sha256', secret).update(payload).digest('base64url');

export function signSnippetToken(claims: SnippetClaims, keyring: SnippetKeyring): string {
  const secret = keyring.keys.get(keyring.activeVersion);
  if (secret === undefined) throw new Error('The active snippet signing key is missing');
  const payload = Buffer.from(
    JSON.stringify({
      v: keyring.activeVersion,
      s: claims.snippetId,
      i: claims.index,
      // Rounded up: a link never stops working before the time it was given.
      e: Math.ceil(claims.expiresAt / MS_PER_SECOND),
    }),
  ).toString('base64url');
  return `${payload}.${mac(secret, payload)}`;
}

function decodePayload(segment: string): unknown {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

/**
 * The claims of a genuine token. The signature is compared as canonical base64url text in
 * constant time, so a re-encoded (non-canonical) signature is refused too.
 */
export function verifySnippetToken(
  token: string,
  keyring: SnippetKeyring,
  now: EpochMs,
): SnippetVerification {
  if (token.length > MAX_TOKEN_LENGTH) return INVALID;
  const [payload, signature, ...rest] = token.split('.');
  if (payload === undefined || signature === undefined || rest.length > 0) return INVALID;
  if (!SEGMENT.test(payload) || signature.length !== SIGNATURE_LENGTH) return INVALID;
  const parsed = payloadSchema.safeParse(decodePayload(payload));
  if (!parsed.success) return INVALID;
  const secret = keyring.keys.get(parsed.data.v);
  if (secret === undefined || !safeEqual(mac(secret, payload), signature)) return INVALID;
  const claims: SnippetClaims = {
    snippetId: parsed.data.s,
    index: parsed.data.i,
    expiresAt: parsed.data.e * MS_PER_SECOND,
  };
  return claims.expiresAt <= now ? { ok: false, reason: 'expired', claims } : { ok: true, claims };
}
