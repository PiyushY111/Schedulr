import { createHmac } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PERIOD_MS = 30_000;

function base32Decode(text: string): Buffer {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text.toUpperCase().replace(/[\s=]/g, '')) {
    buffer = ((buffer << 5) | ALPHABET.indexOf(char)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

export const totpStep = (atMs = Date.now()) => Math.floor(atMs / PERIOD_MS);

/**
 * F01: what an authenticator app shows for `secret` (RFC 6238: SHA-1, 6 digits, 30 s), computed
 * independently of the API's own implementation.
 */
export function totp(secret: string, step = totpStep()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Each code is accepted once: wait for a step after `usedStep` (at most 30 s). */
export async function freshTotp(secret: string, usedStep: number): Promise<string> {
  while (totpStep() <= usedStep) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return totp(secret);
}
