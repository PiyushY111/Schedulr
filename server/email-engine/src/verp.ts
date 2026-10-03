import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * VERP bounce addresses: `b+<messageUuidWithoutDashes>-<hmac10>@<returnPathDomain>`. The bounce
 * names the exact message; the HMAC stops forged bounces (backscatter) from suppressing anyone.
 * Lower-case base32 survives MTAs that fold the local part's case.
 */
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const HMAC_CHARS = 10;
const charAt = (index: number) => BASE32.charAt(index);
const VERP_LOCAL = /^b\+([0-9a-f]{32})-([a-z2-7]{10})$/;

function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  return bits > 0 ? out + charAt((value << (5 - bits)) & 31) : out;
}

const tag = (messageId: string, secret: string) =>
  base32(createHmac('sha256', secret).update(`verp.${messageId}`).digest()).slice(0, HMAC_CHARS);

const withDashes = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

export function encodeVerp(messageId: string, returnPathDomain: string, secret: string): string {
  const id = messageId.toLowerCase();
  return `b+${id.replace(/-/g, '')}-${tag(id, secret)}@${returnPathDomain.toLowerCase()}`;
}

/** The message id of a genuine VERP address for `returnPathDomain`; null for anything else. */
export function decodeVerp(
  address: string,
  returnPathDomain: string,
  secret: string,
): string | null {
  const at = address.lastIndexOf('@');
  if (at === -1 || address.slice(at + 1).toLowerCase() !== returnPathDomain.toLowerCase())
    return null;
  const match = VERP_LOCAL.exec(address.slice(0, at).toLowerCase());
  if (match === null) return null;
  const [, hex = '', given = ''] = match;
  const messageId = withDashes(hex);
  const expected = Buffer.from(tag(messageId, secret));
  const actual = Buffer.from(given);
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? messageId : null;
}
