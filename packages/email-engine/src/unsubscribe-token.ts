import { createHmac, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

/**
 * The reminder unsubscribe capability: `base64url(payload).base64url(hmac-sha256)`. No expiry
 * (links in old reminders keep working); `v` allows rotating the format.
 */
const payloadSchema = z.strictObject({
  v: z.literal(1),
  /** Recipient address. */
  e: z.email(),
  s: z.literal('REMINDER'),
  /** Owner (host) id: whose reminders were unsubscribed from. */
  o: z.string().min(1).max(64),
});

export interface UnsubscribeClaims {
  email: string;
  scope: 'REMINDER';
  ownerId: string;
}

const sign = (encoded: string, secret: string) =>
  createHmac('sha256', secret).update(`unsubscribe.${encoded}`).digest();

export function createUnsubscribeToken(
  { email, scope, ownerId }: UnsubscribeClaims,
  secret: string,
): string {
  const encoded = Buffer.from(JSON.stringify({ v: 1, e: email, s: scope, o: ownerId })).toString(
    'base64url',
  );
  return `${encoded}.${sign(encoded, secret).toString('base64url')}`;
}

/** The claims of a genuine token; null for anything tampered, malformed or signed elsewhere. */
export function verifyUnsubscribeToken(token: string, secret: string): UnsubscribeClaims | null {
  const [encoded, signature, ...rest] = token.split('.');
  if (encoded === undefined || signature === undefined || rest.length > 0) return null;
  const expected = sign(encoded, secret);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const parsed = payloadSchema.safeParse(
      JSON.parse(Buffer.from(encoded, 'base64url').toString()),
    );
    return parsed.success
      ? { email: parsed.data.e, scope: parsed.data.s, ownerId: parsed.data.o }
      : null;
  } catch {
    return null;
  }
}
