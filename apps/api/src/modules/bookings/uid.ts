import { randomBytes } from 'node:crypto';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const UID_LENGTH = 22;
/** The largest multiple of 62 below 256: bytes at or above it are dropped (no modulo bias). */
const UNBIASED_LIMIT = 248;

/** The public booking id (decision D2): 22 random base62 characters, about 131 bits. */
export function newBookingUid(): string {
  let uid = '';
  while (uid.length < UID_LENGTH) {
    for (const byte of randomBytes(UID_LENGTH * 2)) {
      if (byte < UNBIASED_LIMIT && uid.length < UID_LENGTH) uid += BASE62[byte % 62] ?? '';
    }
  }
  return uid;
}
